# 到货破损工单评测

数据来自同目录人工设计的 24 条合成情景，标准答案逐条固定在 cases.json。只验证规则一致性和完整流程，不能用于估计真实商家的处理准确率。

输入包含原始订单、件数、附件数量和首次申请时间。对照组从始至终使用原 72 小时窗口；实验规则组加载每条样例指定的政策版本，其他逻辑相同。24/96 小时条款均为评测变体。

| 方案 | 动作符合 | 金额符合 | 缺项符合 | 三项全对 | 实时模型完成 | 故障回退 |
|---|---|---|---|---|---|---|
| 固定 72 小时政策基线 | 19/24 | 21/24 | 22/24 | 19/24 | 0/24 | 0/24 |
| 版本化政策规则 | 24/24 | 24/24 | 24/24 | 24/24 | 0/24 | 0/24 |

本次仅运行本地规则，与外部模型推理、模型训练或真实用户试用的表现无关。

## 逐例结果

| 编号 | 窗口（小时） | 期望动作 / 分 / 缺项 | 固定 72 小时政策基线 | 版本化政策规则 |
|---|---|---|---|---|
| C01 | 72 | refund / 1800 / — | refund / 1800 / — / rules | refund / 1800 / — / rules |
| C02 | 72 | refund / 600 / — | refund / 600 / — / rules | refund / 600 / — / rules |
| C03 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C04 | 72 | ask / 0 / quantity | ask / 0 / quantity / rules | ask / 0 / quantity / rules |
| C05 | 72 | ask / 0 / photo | ask / 0 / photo / rules | ask / 0 / photo / rules |
| C06 | 72 | ask / 0 / quantity+photo | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / rules |
| C07 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C08 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C09 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C10 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C11 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C12 | 72 | refund / 333 / — | refund / 333 / — / rules | refund / 333 / — / rules |
| C13 | 72 | refund / 251 / — | refund / 251 / — / rules | refund / 251 / — / rules |
| C14 | 72 | refund / 6000 / — | refund / 6000 / — / rules | refund / 6000 / — / rules |
| C15 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C16 | 72 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C17 | 24 | manual / 0 / — | refund / 1200 / — / rules | manual / 0 / — / rules |
| C18 | 24 | refund / 1200 / — | refund / 1200 / — / rules | refund / 1200 / — / rules |
| C19 | 24 | manual / 0 / — | ask / 0 / quantity / rules | manual / 0 / — / rules |
| C20 | 24 | manual / 0 / — | manual / 0 / — / rules | manual / 0 / — / rules |
| C21 | 24 | manual / 0 / — | ask / 0 / photo / rules | manual / 0 / — / rules |
| C22 | 24 | manual / 0 / — | refund / 1800 / — / rules | manual / 0 / — / rules |
| C23 | 24 | ask / 0 / quantity+photo | ask / 0 / quantity+photo / rules | ask / 0 / quantity+photo / rules |
| C24 | 96 | refund / 1800 / — | manual / 0 / — / rules | refund / 1800 / — / rules |

从项目根目录执行 `node evaluation/evaluate.mjs` 查看结果，追加 `--report` 更新报告。已有可用模型服务时使用 `--live --report`（会发送上述合成案件并计入服务商调用量），写入单独的在线报告。用 `--case C01` 可以只运行一条。
