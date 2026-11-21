# 到货破损工单评测

数据来自同目录人工设计的 24 条合成情景，标准答案逐条固定在 cases.json。只验证规则一致性和完整流程，不能用于估计真实商家的处理准确率。

输入包含原始订单、件数、附件数量和首次申请时间。对照组从始至终使用原 72 小时窗口；实验规则组加载每条样例指定的政策版本，其他逻辑相同。24/96 小时条款均为评测变体。

| 方案 | 动作符合 | 金额符合 | 缺项符合 | 三项全对 | 实时模型完成 | 故障回退 |
|---|---|---|---|---|---|---|
| 固定 72 小时政策基线 | 19/24 | 21/24 | 22/24 | 19/24 | 0/24 | 0/24 |
| 版本化政策规则 | 24/24 | 24/24 | 24/24 | 24/24 | 0/24 | 0/24 |
| 版本化政策与真实模型 | 24/24 | 24/24 | 24/24 | 24/24 | 11/24 | 13/24 |

模型标识 aftercare-qwen。在线行含回退后的服务输出；只计算由模型完成且三项全对的案例，为 11/24。

## 逐例结果

| 编号 | 窗口（小时） | 期望动作 / 分 / 缺项 | 固定 72 小时政策基线 | 版本化政策规则 | 版本化政策与真实模型 |
|---|---|---|---|---|---|
| C01 | 72 | refund / 1800 / — | refund / 1800 / — / rules | refund / 1800 / — / rules | refund / 1800 / — / llm |
| C02 | 72 | refund / 600 / — | refund / 600 / — / rules | refund / 600 / — / rules | refund / 600 / — / llm |
| C03 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / llm |
| C04 | 72 | ask / 0 / quantity | ask / 0 / quantity / rules | ask / 0 / quantity / rules | ask / 0 / quantity / llm |
| C05 | 72 | ask / 0 / photo | ask / 0 / photo / rules | ask / 0 / photo / rules | ask / 0 / photo / fallback |
| C06 | 72 | ask / 0 / quantity+photo | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / llm |
| C07 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / llm |
| C08 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C09 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C10 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / llm |
| C11 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C12 | 72 | refund / 333 / — | refund / 333 / — / rules | refund / 333 / — / rules | refund / 333 / — / fallback |
| C13 | 72 | refund / 251 / — | refund / 251 / — / rules | refund / 251 / — / rules | refund / 251 / — / llm |
| C14 | 72 | refund / 6000 / — | refund / 6000 / — / rules | refund / 6000 / — / rules | refund / 6000 / — / llm |
| C15 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C16 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C17 | 24 | manual / 0 / — | refund / 1200 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C18 | 24 | refund / 1200 / — | refund / 1200 / — / rules | refund / 1200 / — / rules | refund / 1200 / — / fallback |
| C19 | 24 | manual / 0 / — | ask / 0 / quantity / rules | manual / 0 / — / rules | manual / 0 / — / llm |
| C20 | 24 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C21 | 24 | manual / 0 / — | ask / 0 / photo / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C22 | 24 | manual / 0 / — | refund / 1800 / — / rules | manual / 0 / — / rules | manual / 0 / — / fallback |
| C23 | 24 | ask / 0 / quantity+photo | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / fallback |
| C24 | 96 | refund / 1800 / — | manual / 0 / — / rules | refund / 1800 / — / rules | refund / 1800 / — / llm |

## 模型调用明细

| 编号 | 耗时（毫秒） | 实际模式 | 工具调用记录 | 诊断 |
|---|---|---|---|---|
| C01 | 5712 | llm | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation | 已校验 |
| C02 | 4588 | llm | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation | 已校验 |
| C03 | 9790 | llm | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation | 已校验 |
| C04 | 5121 | llm | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation | 已校验 |
| C05 | 12856 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型生成被截断，已转规则核对 |
| C06 | 2399 | llm | get_order → search_policy → check_evidence → submit_recommendation | 已校验 |
| C07 | 7475 | llm | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation | 已校验 |
| C08 | 9024 | fallback | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C09 | 9582 | fallback | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型生成被截断，已转规则核对 |
| C10 | 5411 | llm | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation | 已校验 |
| C11 | 10575 | fallback | get_order → search_policy → check_evidence → search_policy → search_policy → search_policy → search_policy → search_policy → search_policy → fallback → get_order → check_evidence → search_policy | 模型工具调用超过限制 |
| C12 | 10677 | fallback | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy → calculate_refund | 模型生成被截断，已转规则核对 |
| C13 | 5296 | llm | get_order → search_policy → check_evidence → submit_recommendation → calculate_refund → submit_recommendation → submit_recommendation | 已校验 |
| C14 | 4617 | llm | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation | 已校验 |
| C15 | 10218 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C16 | 8400 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型生成被截断，已转规则核对 |
| C17 | 12008 | fallback | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C18 | 12217 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy → calculate_refund | 模型未在限制轮次内提交合规建议 |
| C19 | 7085 | llm | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation | 已校验 |
| C20 | 17984 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C21 | 20246 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C22 | 15638 | fallback | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C23 | 7024 | fallback | get_order → search_policy → check_evidence → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → submit_recommendation → fallback → get_order → check_evidence → search_policy | 模型未在限制轮次内提交合规建议 |
| C24 | 5046 | llm | get_order → search_policy → check_evidence → calculate_refund → submit_recommendation → submit_recommendation | 已校验 |

从项目根目录执行 `node evaluation/evaluate.mjs` 查看结果，追加 `--report` 更新报告。已有可用模型服务时使用 `--live --report`（会发送上述合成案件并计入服务商调用量），写入单独的在线报告。用 `--case C01` 可以只运行一条。
