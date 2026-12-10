"""Serve the dashboard and its notebook on this computer only."""

import argparse
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
from threading import Lock
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import urlopen
import webbrowser


ROOT = Path(__file__).resolve().parent
STATIC = {"/": "index.html", "/index.html": "index.html", "/styles.css": "styles.css",
          "/data.js": "data.js", "/core.js": "core.js", "/images.js": "images.js",
          "/markdown.js": "markdown.js", "/app.js": "app.js",
          "/vendor/katex.min.js": "vendor/katex.min.js"}
CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png",
                 ".md": "text/plain; charset=utf-8"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY CHECK(id = 1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS logs (
    id TEXT PRIMARY KEY, task TEXT NOT NULL, chapter TEXT NOT NULL,
    summary TEXT NOT NULL, record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS journal_scope ON logs(task, chapter);
"""


class Conflict(ValueError):
    pass


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def matching_logs(connection, scope):
    if scope == "all":
        return connection.execute("SELECT record FROM logs")
    if scope == "index":
        return ()
    task, _, chapter = scope.partition(":")
    if task == "unassigned" and not chapter:
        return connection.execute("SELECT record FROM logs WHERE task = ''")
    if not re.fullmatch(r"task[1-9]", task) or (chapter and not re.fullmatch(r"[A-Z0-9]{1,8}", chapter)):
        raise ValueError("任务或章节无效。")
    if chapter:
        return connection.execute("SELECT record FROM logs WHERE task = ? AND chapter = ?", (task, chapter))
    return connection.execute("SELECT record FROM logs WHERE task = ?", (task,))


def read_progress(connection):
    row = connection.execute("SELECT value FROM progress WHERE id = 1").fetchone()
    return json.loads(row[0]) if row else None


def write_log(connection, log):
    summary = {name: log.get(name, "") for name in
               ("id", "taskId", "chapterCode", "date", "createdAt", "title", "minutes")}
    summary["imageCount"] = len(log.get("images", []))
    connection.execute(
        "INSERT OR REPLACE INTO logs(id, task, chapter, summary, record) VALUES (?, ?, ?, ?, ?)",
        (summary["id"], summary["taskId"], summary["chapterCode"], encode(summary), encode(log)),
    )


class Notebook:
    def __init__(self, directory):
        directory.mkdir(parents=True, exist_ok=True)
        self.database = directory / "课程笔记.sqlite3"
        self.backup_file = directory / "课程笔记-自动备份.sqlite3"
        self.backup_lock = Lock()
        self.backed_up_revision = None
        with closing(self.connect()) as connection:
            connection.executescript(SCHEMA)

    def connect(self):
        return sqlite3.connect(self.database, timeout=10)

    def read(self, scope, include_index):
        with closing(self.connect()) as connection:
            connection.execute("BEGIN")
            result = {"progress": read_progress(connection),
                      "logs": [json.loads(row[0]) for row in matching_logs(connection, scope)]}
            if include_index:
                result["index"] = self.index(connection)
            return result

    @staticmethod
    def index(connection):
        return [json.loads(row[0]) for row in connection.execute("SELECT summary FROM logs")]

    def search_logs(self, query, *, full=False, offset=0):
        terms = query.lower().split()
        if not terms or len(query) > 120:
            raise ValueError("请输入 1 至 120 字的搜索关键词。")
        if not 0 <= offset <= 3000:
            raise ValueError("搜索页码无效。")
        limit = 12 if full else 60
        matches = []
        total = 0
        with closing(self.connect()) as connection:
            connection.execute("BEGIN")
            rows = connection.execute("""
                SELECT summary, json_extract(record, '$.content')
                FROM logs
                ORDER BY json_extract(summary, '$.date') DESC,
                         json_extract(summary, '$.createdAt') DESC, id
            """)
            for raw_summary, content in rows:
                summary = json.loads(raw_summary)
                text = f"{summary['title']} {content}".lower()
                if all(term in text for term in terms):
                    if offset <= total < offset + limit:
                        if full:
                            row = connection.execute("SELECT record FROM logs WHERE id = ?", (summary["id"],)).fetchone()
                            matches.append(json.loads(row[0]))
                        else:
                            matches.append({**summary, "content": content})
                    total += 1
        return {"logs": matches, "total": total, "limit": limit}

    def save(self, data, *, replace=False, scope=None):
        progress = data["progress"]
        expected = data["revision"]
        if not isinstance(progress, dict) or "logs" in progress or not isinstance(expected, int):
            raise ValueError("进度数据格式无效。")
        with closing(self.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            current = read_progress(connection)
            revision = current["revision"] if current else 0
            if revision != expected:
                raise Conflict("另一个窗口已更新笔记。请复制当前草稿，再刷新读取新版。")
            if replace:
                connection.execute("DELETE FROM logs")
            else:
                connection.executemany("DELETE FROM logs WHERE id = ?", ((key,) for key in data["removed"]))
            for log in data["logs"]:
                write_log(connection, log)
            if connection.execute("SELECT count(*) FROM logs").fetchone()[0] > 3000:
                raise ValueError("日志已达 3000 条，请先导出归档。")
            progress["revision"] = revision + 1
            connection.execute("INSERT OR REPLACE INTO progress VALUES (1, ?)", (encode(progress),))
            result = {"revision": progress["revision"], "index": self.index(connection)}
            if scope is not None:
                result["progress"] = progress
                result["logs"] = [json.loads(row[0]) for row in matching_logs(connection, scope)]
            return result

    def backup(self):
        with self.backup_lock, closing(self.connect()) as source:
            progress = read_progress(source)
            if not progress or progress["revision"] == self.backed_up_revision:
                return
            temporary = self.backup_file.with_suffix(".tmp")
            with closing(sqlite3.connect(temporary)) as target:
                source.backup(target)
            temporary.replace(self.backup_file)
            self.backed_up_revision = progress["revision"]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def respond(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def json(self, status, data):
        self.respond(status, encode(data).encode("utf-8"), "application/json; charset=utf-8")

    def check_origin(self):
        if self.headers.get("Host") != self.server.authority:
            raise PermissionError("请求地址无效。")
        if self.headers.get("Origin") not in (None, f"http://{self.server.authority}"):
            raise PermissionError("请从本地学习看板操作。")

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        try:
            self.check_origin()
            path = urlsplit(self.path)
            params = parse_qs(path.query)
            scope = params.get("scope", ["all"])[0]
            notebook = self.server.notebook
            if method == "GET" and path.path == "/api/status":
                self.json(HTTPStatus.OK, {"app": "rag-local-notebook", "folder": str(notebook.database.parent)})
            elif method == "GET" and path.path in ("/api/journal", "/api/export"):
                self.json(HTTPStatus.OK, notebook.read(scope, path.path == "/api/journal"))
            elif method == "GET" and path.path == "/api/search":
                self.json(HTTPStatus.OK, notebook.search_logs(
                    params.get("q", [""])[0], full=params.get("view") == ["journal"],
                    offset=int(params.get("offset", ["0"])[0]),
                ))
            elif method == "POST" and path.path in ("/api/save", "/api/restore", "/api/switch", "/api/merge"):
                if self.headers.get_content_type() != "application/json":
                    raise PermissionError("请求格式无效。")
                if path.path == "/api/switch":
                    notebook.backup()
                    self.json(HTTPStatus.OK, notebook.read(scope, True))
                else:
                    data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
                    replace = path.path == "/api/restore"
                    merge = path.path == "/api/merge"
                    if replace or merge:
                        notebook.backup()
                    result = notebook.save(data, replace=replace, scope=scope if merge else None)
                    self.json(HTTPStatus.OK, result)
            elif method == "GET" and (filename := STATIC.get(unquote(path.path))):
                file = ROOT / filename
                self.respond(HTTPStatus.OK, file.read_bytes(), CONTENT_TYPES[file.suffix])
            else:
                self.json(HTTPStatus.NOT_FOUND, {"error": "找不到此页面。"})
        except Conflict as error:
            self.json(HTTPStatus.CONFLICT, {"error": str(error)})
        except PermissionError as error:
            self.json(HTTPStatus.FORBIDDEN, {"error": str(error)})
        except (ValueError, KeyError, TypeError) as error:
            self.json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except FileNotFoundError:
            self.json(HTTPStatus.NOT_FOUND, {"error": "文件不存在。"})
        except (OSError, sqlite3.Error) as error:
            self.json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"本地笔记读写失败：{error}"})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--notes-dir", type=Path, default=ROOT / "local-data")
    parser.add_argument("--open", action="store_true", dest="open_browser")
    args = parser.parse_args()
    authority = f"127.0.0.1:{args.port}"
    url = f"http://{authority}"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        with urlopen(f"{url}/api/status", timeout=2) as response:
            status = json.load(response)
        if status.get("app") != "rag-local-notebook" or Path(status["folder"]) != args.notes_dir.resolve():
            raise RuntimeError(f"端口 {args.port} 已被其他服务占用。")
        if args.open_browser:
            webbrowser.open(url)
        return
    with server:
        server.authority = authority
        server.notebook = Notebook(args.notes_dir.resolve())
        if args.open_browser:
            webbrowser.open(url)
        server.serve_forever()


if __name__ == "__main__":
    main()
