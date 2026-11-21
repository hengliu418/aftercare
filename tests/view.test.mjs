import {test} from 'node:test';
import assert from 'node:assert/strict';
import {details} from '../public/case.js';

test('both parties see a review prompt for a photo with no computed quality score',()=>{
  const t={id:'AS-view',orderId:'O-view',order:{quantity:1,totalCents:100},events:[],
    status:'in_review',evidence:[{name:'tiny.png',url:'/api/evidence/PH-view',quality:null}]};
  for(const role of ['customer','merchant'])
    assert.match(details(t,{role}),/未生成清晰度评分，请查看原图/);
});
