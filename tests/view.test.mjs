import {test} from 'node:test';
import assert from 'node:assert/strict';
import {details} from '../public/case.js';

test('both parties see a review prompt for a photo with no computed quality score',()=>{
  const t={id:'AS-view',orderId:'O-view',order:{quantity:1,totalCents:100},events:[],
    status:'in_review',evidence:[{name:'tiny.png',url:'/api/evidence/PH-view',quality:null}]};
  for(const role of ['customer','merchant'])
    assert.match(details(t,{role}),/未生成清晰度评分，请查看原图/);
});

test('review keeps the merchant action beside the advisory amount and outside the evidence disclosure',()=>{
  const t={status:'in_review',order:{},analysis:{recommendation:'refund',amountCents:2040,
    citations:[{id:'DMG-03',title:'示例规则',text:'示例说明'}]}};
  const shop=details(t,{role:'merchant'});
  assert.match(shop,/助手建议金额/);
  assert.ok(shop.indexOf('data-decision')>shop.indexOf('助手建议金额'));
  assert.ok(shop.indexOf('data-decision')<shop.indexOf('规则依据'));
  assert.doesNotMatch(details(t,{role:'customer'}),/data-decision/);
});

test('a merchant decision takes precedence over an earlier suggestion or material request',()=>{
  const t={status:'resolved',order:{},decision:{outcome:'approve',amountCents:1800,note:'调整金额'},
    analysis:{recommendation:'ask',question:'请补照片'}};
  const html=details(t,{role:'customer'});
  assert.ok(html.indexOf('商家处理结果')<html.indexOf('申请材料'));
  assert.match(html,/核定退款金额[\s\S]*18\.00/);
  assert.doesNotMatch(html,/待补信息|data-supplement|data-decision/);
  assert.match(html,/data-confirm/);
});
