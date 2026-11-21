import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPolicy } from '../agent.mjs';

test('同一笔 35 小时工单，修改部署窗口或案例窗口都不会污染固定 72 小时对照', async () => {
  const { evaluateRulePair } = await import('../evaluation/policies.mjs');
  const current = loadPolicy();
  current.clauses.find(clause => clause.id === 'DMG-01').hours = 12;
  current.version = '替代 12 小时店规';
  const sample = {
    order: { deliveredAt:'2026-01-01T00:00:00Z', paidCents:3000, quantity:5, productName:'梨' },
    ticket: { createdAt:'2026-01-02T11:00:00Z', damagedQuantity:1, requestedAction:'refund' },
    evidence: [{ id:'EV' }]
  };
  const normal = await evaluateRulePair(sample, undefined, current);
  assert.equal(normal.outputs.fixed.recommendation, 'refund');
  assert.equal(normal.outputs.fixed.amountCents, 600);
  assert.equal(normal.outputs.policy.recommendation, 'manual');
  const modified = await evaluateRulePair(sample, 96, current);
  assert.equal(modified.outputs.fixed.recommendation, 'refund');
  assert.equal(modified.outputs.policy.recommendation, 'refund');
  assert.equal(current.clauses.find(clause => clause.id === 'DMG-01').hours, 12);
  assert.match(normal.outputs.fixed.citations.find(c => c.id === 'DMG-01').text, /72 小时/);
});

test('超 72 小时的情景，较长现行窗口与较短实验窗口共用同一冻结基线', async () => {
  const { evaluateRulePair } = await import('../evaluation/policies.mjs');
  const current = loadPolicy();
  current.clauses.find(clause => clause.id === 'DMG-01').hours = 168;
  const sample = {
    order: { deliveredAt:'2026-01-01T00:00:00Z', paidCents:3000, quantity:5, productName:'梨' },
    ticket: { createdAt:'2026-01-05T00:00:00Z', damagedQuantity:1, requestedAction:'refund' },
    evidence: [{ id:'EV' }]
  };
  const normal = await evaluateRulePair(sample, undefined, current);
  assert.equal(normal.outputs.fixed.recommendation, 'manual');
  assert.equal(normal.outputs.policy.recommendation, 'refund');
  const modified = await evaluateRulePair(sample, 24, current);
  assert.equal(modified.outputs.fixed.recommendation, 'manual');
  assert.equal(modified.outputs.policy.recommendation, 'manual');
});
