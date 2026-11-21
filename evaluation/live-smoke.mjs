import { writeFile } from 'node:fs/promises';
import { analyzeCase } from '../agent.mjs';

if (!process.env.LLM_MODEL || !process.env.LLM_BASE_URL) throw Error('请设置 LLM_MODEL 和 LLM_BASE_URL。');
const examples = [
  {name:'缺照片和数量', damagedQuantity:null, photos:0, expected:'ask'},
  {name:'三件破损且有附件', damagedQuantity:3, photos:1, expected:'refund'},
];
const rows = [];
for (const sample of examples) {
  const input = {
    order:{id:'DEMO-APPLE',productName:'苹果',paidCents:6800,quantity:10,deliveredAt:'2026-10-01T08:00:00Z'},
    ticket:{createdAt:'2026-10-01T10:00:00Z',requestedAction:'refund',description:'到货后苹果有碰伤，请协助办理部分退款。',damagedQuantity:sample.damagedQuantity},
    evidence:Array.from({length:sample.photos}, (_,i)=>({id:'test-'+i})),
  };
  const start = performance.now();
  const result = await analyzeCase(input, {mode:'llm'});
  rows.push({case:sample.name, expected:sample.expected, mode:result.mode, action:result.recommendation,
    matched:sample.expected===result.recommendation, amountCents:result.amountCents, reason:result.fallbackReason,
    ms:Math.round(performance.now()-start), trace:result.trace, clauses:result.citations.map(c=>c.id)});
}
const report={ model:process.env.LLM_MODEL, examples:rows };
if(process.argv.includes('--report')) await writeFile(new URL('live-smoke.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
if(rows.some(r=>r.mode!=='llm'||!r.matched))process.exitCode=1;
