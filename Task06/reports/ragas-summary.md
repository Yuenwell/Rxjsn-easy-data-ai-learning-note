# D3 evaluation (ragas)

- dataset: `d3-course-v2`
- n_cases: 20
- top_k: 4

## overall metrics
### vector
- gold_chunk_recall_at_k: 0.75
- gold_chunk_precision_at_k: 0.275
- top1_reference_hit: 0.3
- evidence_coverage_at_k: 0.75
- all_required_evidence_at_k: 0.65
- stale_evidence_rate: 0.0625
- context_recall: 0.775
- context_precision: 0.444444
- faithfulness: 0.905354
- answer_relevancy: 0.623108

### hybrid
- gold_chunk_recall_at_k: 0.85
- gold_chunk_precision_at_k: 0.316667
- top1_reference_hit: 0.45
- evidence_coverage_at_k: 0.85
- all_required_evidence_at_k: 0.8
- stale_evidence_rate: 0.075
- context_recall: 0.883333
- context_precision: 0.590278
- faithfulness: 0.939457
- answer_relevancy: 0.764543

## paired comparison (hybrid - vector)

| metric | n | mean delta | 95% CI | p-value | significant |
| --- | ---: | ---: | --- | ---: | --- |
| gold_chunk_recall_at_k | 20 | 0.1 | [-0.025, 0.275] | 0.378762 | False |
| gold_chunk_precision_at_k | 20 | 0.041667 | [-0.020833, 0.1125] | 0.367563 | False |
| top1_reference_hit | 20 | 0.15 | [-0.1, 0.4] | 0.462454 | False |
| evidence_coverage_at_k | 20 | 0.1 | [-0.025, 0.25] | 0.370963 | False |
| all_required_evidence_at_k | 20 | 0.15 | [0.0, 0.3] | 0.249675 | False |
| stale_evidence_rate | 20 | 0.0125 | [0.0, 0.0375] | 1.0 | False |
| context_recall | 20 | 0.108333 | [-0.025, 0.283333] | 0.248575 | False |
| context_precision | 20 | 0.145833 | [0.002778, 0.281944] | 0.052595 | False |
| faithfulness | 20 | 0.034104 | [-0.023752, 0.106516] | 0.392761 | False |
| answer_relevancy | 20 | 0.141435 | [0.005014, 0.285888] | 0.051195 | False |
