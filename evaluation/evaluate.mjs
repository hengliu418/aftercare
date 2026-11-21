import { readFile, writeFile } from 'node:fs/promises';
import { analyzeCase } from '../agent.mjs';
import { evaluateRulePair } from './policies.mjs';

const live = process.argv.includes('--live');
if (live && (!process.env.LLM_BASE_URL || !process.env.LLM_MODEL)) {
  throw Error('在线评测需要配置 LLM_BASE_URL、LLM_MODEL；远端服务通常还要求 LLM_API_KEY。');
}
const suite = JSON.parse(await readFile(new URL('cases.json', import.meta.url), 'utf8'));
const caseArg = process.argv.indexOf('--case');
const caseId = caseArg === -1 ? undefined : process.argv[caseArg + 1];
if (caseArg !== -1 && !suite.some(row => row.id === caseId)) throw Error('--case 需要有效的情景编号，例如 C01。');
const rows = caseId ? suite.filter(row => row.id === caseId) : suite;
const names = { fixed: '固定 72 小时政策基线', policy: '版本化政策规则' };
if (live) names.model = '版本化政策与真实模型';
const totals = Object.fromEntries(Object.keys(names).map(key => [key, { action: 0, amount: 0, missing: 0, exact: 0, model: 0, fallback: 0, modelExact: 0 }]));
const details = [];
const deliveredAt = '2026-09-01T00:00:00Z';
for (const row of rows) {
  const order = { id: 'DEMO', productName: '苹果', quantity: row.quantity ?? 10, paidCents: row.paidCents ?? 6000, deliveredAt };
  const ticket = { description: row.description ?? '请协助处理这次到货破损。',
    requestedAction: row.requestedAction ?? 'refund', damagedQuantity: row.n,
    createdAt: row.hours === null ? null : new Date(Date.parse(deliveredAt) + row.hours * 3600000).toISOString() };
  const evidence = Array.from({ length: row.photos }, (_, i) => ({ id: 'demo-image-' + i }));
  const input = { order, ticket, evidence };
  const { outputs, policy, windowHours } = await evaluateRulePair(input, row.window);
  const started = performance.now();
  if (live) outputs.model = await analyzeCase(input, { mode: 'llm', policy });
  const elapsedMs = Math.round(performance.now() - started);
  const values = {};
  for (const [key, result] of Object.entries(outputs)) {
    const counts = totals[key];
    const flags = [result.recommendation === row.expected[0], result.amountCents === row.expected[1],
      JSON.stringify(result.missing) === JSON.stringify(row.expected[2])];
    counts.action += Number(flags[0]); counts.amount += Number(flags[1]); counts.missing += Number(flags[2]);
    counts.exact += Number(flags.every(Boolean));
    counts.model += Number(result.mode === 'llm'); counts.fallback += Number(result.mode === 'fallback');
    counts.modelExact += Number(result.mode === 'llm' && flags.every(Boolean));
    values[key] = [result.recommendation, result.amountCents, result.missing.join('+') || '—', result.mode].join(' / ');
  }
  details.push({ id: row.id, window: windowHours, expected: [row.expected[0], row.expected[1], row.expected[2].join('+') || '—'].join(' / '), values,
    model: outputs.model, elapsedMs });
}

const n = rows.length;
const score = x => x + '/' + n;
const report = [
  '# 到货破损工单评测', '',
  '数据来自同目录人工设计的 ' + n + ' 条合成情景，标准答案逐条固定在 cases.json。只验证规则一致性和完整流程，不能用于估计真实商家的处理准确率。', '',
  '输入包含原始订单、件数、附件数量和首次申请时间。对照组从始至终使用原 72 小时窗口；实验规则组加载每条样例指定的政策版本，其他逻辑相同。24/96 小时条款均为评测变体。', '',
  '| 方案 | 动作符合 | 金额符合 | 缺项符合 | 三项全对 | 实时模型完成 | 故障回退 |',
  '|---|---|---|---|---|---|---|',
  ...Object.entries(totals).map(([key, c]) => '| ' + [names[key], score(c.action), score(c.amount), score(c.missing), score(c.exact), score(c.model), score(c.fallback)].join(' | ') + ' |'),
  '', live ? '模型标识 ' + process.env.LLM_MODEL + '。在线行含回退后的服务输出；只计算由模型完成且三项全对的案例，为 ' + totals.model.modelExact + '/' + n + '。' : '本次仅运行本地规则，与外部模型推理、模型训练或真实用户试用的表现无关。',
  '', '## 逐例结果', '', '| 编号 | 窗口（小时） | 期望动作 / 分 / 缺项 | ' + Object.values(names).join(' | ') + ' |',
  '|---|---|---|' + Object.keys(names).map(() => '---|').join(''),
  ...details.map(r => '| ' + [r.id, r.window, r.expected, ...Object.values(r.values)].join(' | ') + ' |'),
  ...(live ? ['', '## 模型调用明细', '', '| 编号 | 耗时（毫秒） | 实际模式 | 工具调用记录 | 诊断 |','|---|---|---|---|---|',
    ...details.map(r => '| ' + [r.id, r.elapsedMs, r.model.mode, r.model.trace.map(s => s.tool).join(' → '), r.model.fallbackReason ?? '已校验'].join(' | ') + ' |')] : []),
  '', '从项目根目录执行 `node evaluation/evaluate.mjs` 查看结果，追加 `--report` 更新报告。已有可用模型服务时使用 `--live --report`（会发送上述合成案件并计入服务商调用量），写入单独的在线报告。用 `--case C01` 可以只运行一条。', ''
].join('\n');
const reportName = (live ? 'model-results' : 'rules-results') + (caseId ? '-' + caseId : '') + '.md';
if (process.argv.includes('--report')) await writeFile(new URL(reportName, import.meta.url), report);
console.log(report);
