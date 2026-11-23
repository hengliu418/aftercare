import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { analyzeCase } from './agent.mjs';
import { inspectPhoto } from './vision/assess.mjs';

export class ApiError extends Error {
  constructor(status,message){ super(message); this.status=status; }
}
export function check(condition, status, message) { if(!condition) throw new ApiError(status,message); }
function text(value,field,min,max) {
  check(typeof value==='string' && value.trim().length>=min && value.trim().length<=max,400,field+'长度应在 '+min+' 至 '+max+' 个字符之间。');
  return value.trim();
}
const makeId = prefix => prefix+'-'+randomUUID();
const now = () => new Date().toISOString();
const event = (at,actor,text) => ({at,actor,text});

function validateQuantity(value,order) {
  if(value==null) return null;
  check(Number.isInteger(value) && value>=1 && value<=order.quantity,400,'破损数量须为订单数量范围内的正整数。');
  return value;
}

async function decodePhotos(items=[]) {
  check(Array.isArray(items) && items.length<=3,400,'单次最多上传 3 张凭证。');
  const result=[];
  for(const item of items) {
    check(item && typeof item==='object',400,'图片格式无效。');
    const name=text(item.name,'图片名称',1,120);
    const raw=item.dataUrl;
    check(typeof raw==='string' && raw.length<2800000,400,'每张照片最多 2 MiB。');
    const match=raw.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/);
    check(match,400,'请选择 PNG 或 JPEG 图片。');
    const bytes=Buffer.from(match[2],'base64'), mime=match[1];
    check(bytes.length<=2*1024*1024 && bytes.toString('base64')===match[2],400,'图片编码或大小无效。');
    const valid=mime==='image/png'
      ? bytes.length>33 && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && bytes.toString('ascii',12,16)==='IHDR' && bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND'
      : bytes.length>16 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255 && bytes.at(-2)===255 && bytes.at(-1)===217;
    check(valid,400,'图片内容与文件格式不符。');
    const {valid:decoded,quality}=await inspectPhoto(bytes,mime);
    check(decoded,400,'凭证图片无法解码或尺寸超过限制，请重新选择图片。');
    result.push({id:makeId('PH'),name,mime,bytes,quality});
  }
  return result;
}
const metadata=photos=>photos.map(({id,name,quality})=>({id,name,quality:quality??null,url:'/api/evidence/'+id}));
function initial(order,body,photos,at=now()) {
  return {
    id:makeId('AS'),orderId:order.id,description:text(body.description,'问题描述',2,2000),
    damagedQuantity:validateQuantity(body.damagedQuantity,order),requestedAction:'refund',
    evidence:metadata(photos),events:[event(at,order.customerName,'提交到货破损申请')],
    createdAt:at,updatedAt:at,version:1,decision:null,assessments:[],
  };
}
async function analyze(ticket,order,opts,materialVersion=ticket.version) {
  const analysis=await analyzeCase({
    order:{...order,productName:order.product,paidCents:order.totalCents},
    ticket:{description:ticket.description,damagedQuantity:ticket.damagedQuantity,requestedAction:'refund',createdAt:ticket.createdAt},
    evidence:ticket.evidence.map(({id,name,quality})=>({id,name,quality})),
  },opts);
  ticket.analysis=analysis;
  ticket.status=analysis.status==='needs_info'?'needs_info':'in_review';
  const at=now();
  ticket.assessments.push({
    version:materialVersion,at,
    materials:{
      damagedQuantity:ticket.damagedQuantity,
      description:ticket.description,
      evidenceIds:ticket.evidence.map(photo=>photo.id),
    },
    analysis,
  });
  ticket.events.push(event(at,'售后助手',ticket.status==='needs_info'?'发起补料请求':'提交处理建议，等待商家复核'));
}
async function persist(store,ticket,photos,version) {
  check(await store.transaction(()=>store.save(ticket,photos,version)),409,'工单或订单状态已更新，请刷新后重试。');
  return store.ticket(ticket.id);
}
export async function createTicket(store,user,body) {
  check(user.role==='customer',403,'仅顾客可以提交工单。');
  const order=await store.order(text(body.orderId,'订单编号',1,80));
  check(order && order.userId===user.id,404,'未找到订单。');
  check(!(await store.forOrder(order.id)),409,'该订单已经提交过工单。');
  const photos=await decodePhotos(body.photos);
  const ticket=initial(order,body,photos);
  await analyze(ticket,order);
  return persist(store,ticket,photos,0);
}
export async function getTicket(store,user,id) {
  const ticket=await store.ticket(id);
  check(ticket && (user.role==='merchant' || ticket.order.userId===user.id),404,'未找到工单。');
  return ticket;
}
export async function changeTicket(store,user,id,action,body) {
  const ticket=await getTicket(store,user,id);
  const role=action==='decision'?'merchant':'customer';
  check(user.role===role,403,'当前账号没有此操作权限。');
  check(Number.isInteger(body.version),400,'缺少有效的工单版本。');
  check(body.version===ticket.version,409,'工单已更新，请刷新后重试。');
  let photos=[];
  const at=now();
  if(action==='supplement') {
    check(['needs_info','in_review'].includes(ticket.status),409,'该工单已完成审核。');
    const note=body.description==null?'':text(body.description,'补充说明',0,2000);
    const qty=validateQuantity(body.damagedQuantity,ticket.order);
    photos=await decodePhotos(body.photos);
    check(photos.length+ticket.evidence.length<=6,400,'每笔工单最多保存 6 张凭证。');
    check(note || photos.length || (qty!==null && qty!==ticket.damagedQuantity),400,'请填写补充说明、更新数量或添加凭证。');
    if(note) ticket.description+='\n补充：'+note;
    check(ticket.description.length<=10000,400,'该工单补充说明已达到长度上限。');
    if(qty!==null) ticket.damagedQuantity=qty;
    ticket.evidence.push(...metadata(photos));
    ticket.events.push(event(at,user.name,'补充申请材料'+(note?' · '+note:'')));
    await analyze(ticket,ticket.order,undefined,ticket.version+1);
  } else if(action==='decision') {
    check(ticket.status==='in_review' || ticket.status==='needs_info',409,'该工单已完成审核。');
    check(['approve','reject'].includes(body.outcome),400,'请选择审核结果。');
    check(body.outcome!=='approve' || ticket.status==='in_review',409,'材料待补齐后方可批准。');
    const amount=body.amountCents;
    check(Number.isSafeInteger(amount) && amount>=0 && amount<=ticket.order.totalCents,400,'处理金额须为整数分且不得超过实付。');
    check(body.outcome==='approve'?amount>0:amount===0,400,'批准金额须大于零，驳回金额须为零。');
    const note=text(body.note,'审核说明',1,2000);
    ticket.decision={outcome:body.outcome,amountCents:amount,note};
    ticket.status='resolved';
    ticket.events.push(event(at,user.name,body.outcome==='approve'?'已批准退款方案，等待顾客确认':'已驳回申请，等待顾客确认'));
  } else {
    check(ticket.status==='resolved',409,'商家审核完成后才能确认结案。');
    ticket.status='closed';
    ticket.events.push(event(at,user.name,'已确认处理结果，工单结案'));
  }
  ticket.version++;
  ticket.updatedAt=at;
  return persist(store,ticket,photos,body.version);
}
export async function seedSamples(store) {
  if(await store.seeded()) return;
  const bytes=await readFile(new URL('./fixtures/sample-evidence.png',import.meta.url));
  const samples=[];
  for(const [index,id] of ['O-1004','O-2001','O-2002'].entries()) {
    const order=await store.order(id);
    const photos=index?[{id:makeId('PH'),name:'破损位置示意.png',mime:'image/png',bytes,quality:null}]:[];
    const at=new Date(Date.now()-(index+1)*3600000).toISOString();
    const ticket=initial(order,{description:index?'签收后开箱发现两颗苹果表面有明显压痕，申请部分退款。':'今天收到的苹果有磕伤，想申请部分退款。',damagedQuantity:index?2:null},photos,at);
    ticket.id='AS-DEMO-00'+(index+1);
    await analyze(ticket,order,{mode:'rules'});
    // Static examples use a consistent historical timeline.
    for(const item of ticket.events) item.at=at;
    ticket.assessments[0].at=at;
    if(index===2){
      ticket.status='closed';
      ticket.decision={outcome:'approve',amountCents:1400,note:'已核对顾客提交的材料，批准两件商品的部分退款方案。'};
      ticket.events.push(event(at,'陆青','已批准退款方案'),event(at,order.customerName,'已确认处理结果，工单结案'));
    }
    samples.push({ticket,photos});
  }
  await store.transaction(async()=>{
    if(await store.seeded()) return;
    for(const {ticket,photos} of samples) await store.save(ticket,photos,0);
    await store.markSeeded();
  });
}

