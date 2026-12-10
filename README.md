# Rxjsn · Easy Data × AI 学习笔记

记录我参加 Datawhale《Easy Data × AI》课程期间的学习笔记、环境配置、代码练习和问题排查。

按共学任务整理成果，方便回顾，也方便通过目录查看每次学习记录。

## 学习目录

| 任务 | 学习主题 | 笔记 |
| --- | --- | --- |
| Task01 | 环境准备与课前导读 | [查看图文笔记](Task01/README.md) |
| Task02 | Agent 场景识别、模型 API 与 AI 原生数据库基础 | [查看图文笔记](Task02/README.md) |
| Task03 | RAG 产品设计与向量检索 | [查看图文笔记](Task03/README.md) · [I2 课后行动](Task03/I2-action/README.md) |
| Task04 | AI 应用数据层与 SQL × AI | [查看图文笔记](Task04/README.md) · [D2 课后行动](Task04/D2-action/README.md) · [I3 课后行动](Task04/I3-action/README.md) |
| Task05 | 记忆系统设计与 File SQL | [查看图文笔记](Task05/README.md) |
| Task06 | Agentic RAG 实战与 AI 列 | [查看图文笔记](Task06/README.md) · [D3 评测报告](Task06/README.md#d3_5) |
| Task07 | Skill 知识管理与上下文工程 | [查看图文笔记](Task07/README.md) |
| Task08 | Agent 记忆系统开发与 PowerContext | [查看图文笔记](Task08/README.md) |
| Task09 | 综合案例、评测与课程总结 | [查看图文笔记](Task09/README.md) · [D5 课后行动](Task09/README.md#d5-action) |

> 任务主题按本期共学安排概括。

## 从 Task01 开始

[**Task01：环境准备与课前导读 →**](Task01/README.md)

这份笔记包含：

- Shell、Python 和依赖环境准备。
- 模型 API、Git 与 seekdb 的配置记录。
- F0、F1、F2 的阅读与理解。
- 实际截图、学习思考，以及问题与解决记录。

## 开源学习工具

[**学有所记 · 学习进度看板 →**](tools/learning-dashboard/README.md)

可以下载后离线使用，记录任务进度、图文日志和参考来源，并按 Task 导出 Markdown 与截图。分享版从零进度开始，用户记录保存在各自浏览器中；源码不包含个人学习数据。工具代码采用 [MIT 许可证](tools/learning-dashboard/LICENSE)。

## 仓库结构

```text
.
├── README.md              # 学习目录
├── Task01/
│   ├── README.md          # Task01 图文笔记
│   └── images/            # 笔记引用的截图
├── Task02/
│   ├── README.md          # P1、D1、I1 图文笔记
│   └── images/
├── Task03/
│   ├── README.md          # P2、I2 图文笔记
│   ├── images/
│   └── I2-action/         # 检索评测、截图和实验数据
├── Task04/
│   ├── README.md          # D2、I3 图文笔记
│   ├── images/
│   ├── D2-action/         # 电子资料的三路检索对照
│   └── I3-action/         # 产品评论智能加工实验
├── Task05/
│   ├── README.md          # P3、I4 图文笔记
│   └── images/
├── Task06/
│   ├── README.md          # D3、I5 学习笔记
│   ├── images/            # 运行截图
│   └── reports/           # 离线评测、RAGAS 与检索基准
├── Task07/
│   ├── README.md          # P4、I6 学习笔记与 PowerContext 实操
│   └── images/
├── Task08/
│   ├── README.md          # D4、I7 学习笔记与实验
│   └── images/
├── Task09/
│   ├── README.md          # P5、D5、I8 学习笔记与评测
│   └── images/
└── tools/
    └── learning-dashboard/ # 可独立使用的开源学习看板
```

后续任务会增加相应目录。代码练习随对应任务一起整理，并补充运行方法与实际结果。

## 笔记作者与 AI 辅助说明

个人笔记由本人撰写，记录学习过程、理解与实践结果。AI 协助开发学习看板、导出与整理排版，也协助整理 Task03 的案例、运行 I2 检索评测，以及完成 Task04 的 D2 检索对照和 I3 实验。Task09 的 I8 小样本评测有 GPT 协助执行和整理。实验过程与公开结果附在对应笔记中。

## 课程与引用

- [Datawhale · Easy Data × AI 课程仓库](https://github.com/datawhalechina/easy-data-x-ai)
- [课程在线阅读](https://datawhalechina.github.io/easy-data-x-ai/course-intro.html)

本仓库为个人学习记录。各篇笔记末尾列出实际参考的课程、开源库与资料；引用或改写的内容遵循原来源的许可要求。

欢迎交流与指正。
