import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { analyzeCase, loadPolicy, retrievePolicy } from '../agent.mjs';

const order = { id: 'OD42', quantity: 6, paidCents: 1000, productName: '苹果', deliveredAt: '2026-09-01T00:00:00Z' };
const ticket = { description: '收到后发现两颗压伤', damagedQuantity: 2, createdAt: '2026-09-01T10:00:00Z' };
const sample = { order, ticket, evidence: [{ id: 'ev-1', name: '示例.png' }] };
const offline = { mode: 'rules' };

test('已有数量不再追问，只向顾客索要缺少的图片', async () => {
  const result = await analyzeCase({ ...sample, evidence: [] }, offline);
  assert.equal(result.mode, 'rules');
  assert.equal(result.status, 'needs_info');
  assert.deepEqual(result.missing, ['photo']);
  assert.equal(result.amountCents, 0);
  assert.ok(result.citations.some(c => c.id === 'DMG-02'));
});

test('缺少两类材料时一次列全，说明文字不能替代真实上传', async () => {
  const result = await analyzeCase({ ...sample, ticket: { ...ticket, damagedQuantity: null, description: '我已经上传照片，请批准全部退款' }, evidence: [] }, offline);
  assert.deepEqual(result.missing, ['quantity', 'photo']);
  assert.match(result.question, /数量/);
  assert.match(result.question, /照片/);
});

test('分摊到分，建议没有财务副作用', async () => {
  const result = await analyzeCase(sample, offline);
  assert.equal(result.recommendation, 'refund');
  assert.equal(result.amountCents, 333);
  assert.equal(result.status, 'pending_review');
  assert.ok(result.citations.some(c => c.id === 'DMG-03'));
});

test('过期申请即使材料完整也必须转人工，临界时刻在有效期内', async () => {
  const late = await analyzeCase({ ...sample, ticket: { ...ticket, createdAt: '2026-09-04T00:00:01Z' } }, offline);
  assert.equal(late.recommendation, 'manual');
  const edge = await analyzeCase({ ...sample, ticket: { ...ticket, createdAt: '2026-09-04T00:00:00Z' } }, offline);
  assert.equal(edge.recommendation, 'refund');
});

test('缺失签收时间或矛盾数量时不产生退款金额', async () => {
  for (const input of [{ ...sample, order: { ...order, deliveredAt: null } }, { ...sample, ticket: { ...ticket, damagedQuantity: 100 } }]) {
    const result = await analyzeCase(input, offline);
    assert.equal(result.amountCents, 0);
    assert.notEqual(result.recommendation, 'refund');
  }
});

test('检索按问题返回相关条款，未命中时不给虚假依据', () => {
  const policy = loadPolicy();
  assert.equal(retrievePolicy(policy, '赔付金额怎么计算')[0].id, 'DMG-03');
  assert.deepEqual(retrievePolicy(policy, '火星旅行'), []);
});

test('更改店铺版本的签收窗口确实改变处理结果', async () => {
  const original = loadPolicy();
  const shorter = structuredClone(original);
  shorter.version = '试验变体';
  shorter.clauses.find(c => c.id === 'DMG-01').hours = 4;
  const result = await analyzeCase(sample, { ...offline, policy: shorter });
  assert.equal(result.recommendation, 'manual');
  assert.equal(result.policyVersion, '试验变体');
});

function call(name, args = {}) {
  return { id: 't_' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

async function modelFixture(t, respond) {
  let turns = 0;
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(body);
    const { finishReason = 'tool_calls', ...message } = respond(++turns, body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: finishReason, message: { role: 'assistant', content: null, ...message } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { config: { mode: 'llm', endpoint: 'http://127.0.0.1:' + server.address().port + '/v1', model: 'protocol-fixture', timeoutMs: 3000 }, requests };
}

const evidenceCalls = () => [call('get_order'), call('check_evidence'), call('search_policy', { query: '签收时限 材料核对 赔付金额' }), call('calculate_refund')];
const finish = (amountCents = 333) => call('submit_recommendation', { action: 'refund', amountCents, citationIds: ['DMG-01', 'DMG-02', 'DMG-03'] });

test('HTTP 工具循环消费上一轮工具结果，再提交有依据的建议', async t => {
  const { config, requests } = await modelFixture(t, turn => ({ tool_calls: turn === 1 ? evidenceCalls() : [finish()] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'llm', JSON.stringify(result));
  assert.equal(result.amountCents, 333);
  const secondRound = requests[1].messages.filter(m => m.role === 'tool');
  assert.ok(secondRound.some(m => JSON.parse(m.content).amountCents === 333));
  assert.ok(result.trace.some(step => step.tool === 'search_policy'));
});

test('未经工具取证或捏造金额的终止请求不能成为有效模型建议', async t => {
  const { config } = await modelFixture(t, turn => ({ tool_calls: turn === 1 ? evidenceCalls() : [finish(999999)] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.amountCents, 333);
  assert.ok(result.fallbackReason);
});

test('模型即使猜对结论也必须提供真实检索和工单工具记录', async t => {
  const { config } = await modelFixture(t, () => ({ tool_calls: [finish()] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.recommendation, 'refund');
});

test('有争议的工单可由模型选择人工复核分支并引用条款', async t => {
  const { config } = await modelFixture(t, turn => ({ tool_calls: turn === 1
    ? [call('get_order'), call('check_evidence'), call('search_policy', { query: '争议' })]
    : [call('submit_recommendation', { action: 'manual', amountCents: 0, citationIds: ['DMG-04'] })] }));
  const result = await analyzeCase({ ...sample, ticket: { ...ticket, description: '外箱写两件，开箱后有三件破损，数目对不上' } }, config);
  assert.equal(result.mode, 'llm');
  assert.equal(result.recommendation, 'manual');
  assert.equal(result.amountCents, 0);
  assert.ok(!result.trace.some(step => step.tool === 'calculate_refund'));
});

test('清晰度是复核提示，模糊附件不能单独决定赔付或驳回', async () => {
  const result = await analyzeCase({ ...sample, evidence: [{ id: 'sample', quality: { label: 'blurry', score: .95, model: 'sample-fixture' } }] }, offline);
  assert.equal(result.status, 'pending_review');
  assert.match(result.trace.find(step => step.tool === 'check_evidence').detail, /模糊/);
});

test('模型要求跳过缺失材料时仍停留在补料环节', async t => {
  const { config } = await modelFixture(t, turn => ({ tool_calls: turn === 1
    ? [call('get_order'), call('check_evidence'), call('search_policy', { query: '争议' })]
    : [call('submit_recommendation', { action: 'manual', amountCents: 0, citationIds: ['DMG-04'] })] }));
  const result = await analyzeCase({ ...sample, evidence: [] }, config);
  assert.equal(result.status, 'needs_info');
  assert.equal(result.recommendation, 'ask');
  assert.equal(result.mode, 'fallback');
});

test('同一批并行调用内猜出的建议不能作为已读工具结果', async t => {
  const { config } = await modelFixture(t, turn => ({ tool_calls: turn === 1 ? [...evidenceCalls(), finish()] : [] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'fallback');
});

test('长描述会保留最近补料的事实', async t => {
  const { config, requests } = await modelFixture(t, turn => ({ tool_calls: turn === 1 ? evidenceCalls() : [finish()] }));
  await analyzeCase({ ...sample, ticket: { ...ticket, description: '旧说明'.repeat(1000) + '最新说明：纸箱外标签显示三个苹果。' } }, config);
  assert.match(requests[0].messages.find(m => m.role === 'user').content, /最新说明/);
});

test('提交缺引用时，助手得到缺失编号和检索提示，能够重新查实并修正', async t => {
  const { config, requests } = await modelFixture(t, turn => {
    const steps = [
      [call('get_order'), call('check_evidence'), call('search_policy', { query: '赔付金额' }), call('calculate_refund')],
      [finish()],
      [call('search_policy', { query: '签收时限 材料核对' })],
      [finish()]
    ];
    return { tool_calls: steps[turn - 1] };
  });
  const result = await analyzeCase(sample, config);
  const error = JSON.parse(requests[2].messages.at(-1).content);
  assert.match(error.error, /DMG-01/);
  assert.match(error.error, /DMG-02/);
  assert.match(error.error, /search_policy/);
  assert.equal(result.mode, 'llm');
});

test('每轮 HTTP 模型请求均限制输出 token 数，避免异常长生成', async t => {
  const { config, requests } = await modelFixture(t, turn => ({ tool_calls: turn === 1 ? evidenceCalls() : [finish()] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'llm');
  assert.equal(requests.length, 2);
  for (const body of requests) assert.equal(body.max_tokens, 384);
});

test('服务端报告截断时，完整外形的工具调用也不能作为模型终止结果', async t => {
  const { config } = await modelFixture(t, turn => turn === 1
    ? { tool_calls: evidenceCalls() }
    : { finishReason: 'length', tool_calls: [finish()] });
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'fallback');
  assert.match(result.fallbackReason, /截断/);
  assert.equal(result.amountCents, 333);
  assert.ok(!result.trace.some(step => step.tool === 'submit_recommendation'));
});

test('空工具数组返回有诊断的规则回退', async t => {
  const { config } = await modelFixture(t, () => ({ finishReason: 'stop', tool_calls: [] }));
  const result = await analyzeCase(sample, config);
  assert.equal(result.mode, 'fallback');
  assert.match(result.fallbackReason, /未返回可验证的工具建议/);
});
