import { readFileSync } from 'node:fs';
import { analyzeCase, loadPolicy } from '../agent.mjs';

// 历史对照有独立的版本快照，部署规则的变更只影响实验组。
const baseline = JSON.parse(readFileSync(new URL('./baseline-72h.json', import.meta.url), 'utf8'));
if (baseline.clauses.find(c => c.id === 'DMG-01')?.hours !== 72) throw Error('历史基线条款须保持 72 小时。');
for (const clause of baseline.clauses) {
  Object.freeze(clause.keywords);
  Object.freeze(clause);
}
Object.freeze(baseline.clauses);
Object.freeze(baseline);

export async function evaluateRulePair(input, windowHours, current = loadPolicy()) {
  const policy = structuredClone(current);
  const timeClause = policy.clauses.find(c => c.id === 'DMG-01');
  if (windowHours !== undefined) {
    policy.version = '实验专用 · ' + windowHours + ' 小时';
    timeClause.hours = windowHours;
  }
  const fixed = await analyzeCase(input, { mode: 'rules', policy: baseline });
  const versioned = await analyzeCase(input, { mode: 'rules', policy });
  return { policy, windowHours: timeClause.hours, outputs: { fixed, policy: versioned } };
}
