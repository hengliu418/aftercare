import { icon, escape as e, time, money, statusChip, row } from "./view.js";
const modeNames = {
  rules: "规则演示",
  llm: "大模型智能体",
  fallback: "规则回退",
};
const actionNames = {
  ask: "补充材料",
  refund: "建议部分退款",
  replace: "建议补发",
  manual: "交由人工判断",
};
const qualityNames = {
  blurry: "可能模糊",
  clear: "清晰",
  uncertain: "需人工判断",
};
const toolNames = {
  check_evidence: "核对凭证",
  submit_recommendation: "校验处理建议",
  fallback: "切换规则处理",
  get_order: "查询订单",
  lookup_order: "查询订单",
  get_evidence: "核对凭证",
  inspect_evidence: "核对凭证",
  search_policy: "检索店铺规则",
  retrieve_policy: "检索店铺规则",
  calculate_refund: "核算退款",
  finish: "生成建议",
};
export function details(t, user) {
  const customer = user.role === "customer";
  const a = t.analysis;
  const d = t.decision;
  const photos = t.evidence || [];
  const needsInfo = t.status === "needs_info";
  const reviewing = t.status === "in_review";
  const materials = `<section class="block"><h2>申请材料</h2><dl class="compact">${row("破损数量", t.damagedQuantity == null ? "待补充" : t.damagedQuantity + " 件")}</dl><p class="quote">${e(t.description)}</p>
  <h3>图片凭证 <small>${photos.length} 张</small></h3>${photoGrid(photos)}
  ${customer && reviewing ? '<button data-supplement>补充或更正材料</button>' : ""}</section>`;
  const assistantHeading = needsInfo ? (customer ? "请补充申请材料" : "等待顾客补充材料")
    : (d ? "审核前的助手意见" : "助手核对意见");
  const action = customer && needsInfo ? `<button class="primary" data-supplement>${icon("upload", 15)} 补充材料</button>`
    : !customer && (reviewing || needsInfo) ? `<button class="${reviewing ? "primary" : ""}" data-decision>填写复核决定 ${icon("arrow",15)}</button>` : "";
  const assessment = `<section class="block agent-block"><div class="section-title"><h2>${assistantHeading}</h2><span class="mode">${e(modeNames[a?.mode] || "尚无分析")}</span></div>
  ${
    a
      ? `<div class="analysis-body">${needsInfo && a.question
        ? `<p class="question">${e(a.question)}</p>`
        : `<h3>${e(actionNames[a.recommendation] || "处理建议")}</h3><p>${e(a.summary)}</p>`}
  ${a.recommendation === "refund" ? `<p class="money-line">助手建议金额 <strong>${money(a.amountCents)}</strong></p>` : ""}
  ${a.mode === "fallback" && a.fallbackReason ? `<small>回退原因：${e(a.fallbackReason)}</small>` : ""}</div>`
      : '<p class="muted">暂无核对意见。</p>'
  }${action}${a ? analysisEvidence(a) : ""}${assessmentsHistory(t.assessments, photos)}</section>`;
  const decision = d ? `<section class="block decision"><h2>商家处理结果</h2><dl>${row("处理决定", d.outcome === "approve" ? "同意退款" : "未通过") + row("核定退款金额", money(d.amountCents))}</dl><p class="quote">${e(d.note)}</p>${customer && t.status === "resolved" ? '<button class="primary" data-confirm>确认结果并结案</button>' : ""}</section>` : "";
  return `<button class="back" data-nav="tickets">${icon("back", 16)} 返回工单列表</button><div class="page-head case-head"><div><small>${e(t.id)}</small><h1>${e(t.order?.product || "到货破损申请")}</h1><p>${e(t.customerName)} 于 ${time(t.createdAt)} 提交</p></div>${statusChip(t.status)}</div>
  <div class="case-grid"><div class="case-primary">${decision}${needsInfo || (customer && reviewing) ? assessment + materials : materials + assessment}
  </div><aside class="case-side"><section class="block"><h2>订单信息</h2><dl>${row("订单号", t.orderId) + row("购买数量", (t.order?.quantity ?? "—") + " 件") + row("实付金额", money(t.order?.totalCents)) + row("送达时间", time(t.order?.deliveredAt))}</dl></section>
  <section class="block"><h2>处理记录</h2><ol class="timeline">${(t.events || []).map((v) => `<li><time>${time(v.at)}</time><b>${e(v.actor)}</b><p>${e(v.text)}</p></li>`).join("") || "<li>暂无记录</li>"}</ol></section></aside></div>`;
}
function analysisEvidence(a, historical = false) {
  return `  ${a.citations?.length ? `<details class="fold"><summary>${historical ? "当时适用条款" : "规则依据"} <small>${a.citations.length} 条 · ${e(a.policyVersion || "店铺规则")}</small></summary>${a.citations.map((c) => `<div class="citation"><b>${e(c.title)}</b> <small>${e(c.id)}</small><p>${e(c.text)}</p></div>`).join("")}</details>` : ""}
  ${a.trace?.length ? `<details class="fold"><summary>${historical ? "当时调用轨迹" : "工具调用记录"} <small>${a.trace.length} 步</small></summary><ol class="trace">${a.trace.map((x) => `<li><b>${e(toolNames[x.tool] || x.tool)}</b><p>${e(x.detail)}</p></li>`).join("")}</ol></details>` : ""}`;
}
function assessmentsHistory(assessments, photos) {
  if (!assessments?.length) return "";
  const snapshots = [...assessments].reverse().map((entry) => {
    const {analysis, materials} = entry;
    if (!analysis || !materials) return "";
    const missingNames = {quantity: "破损数量", photo: "图片凭证"};
    const missing = (analysis.missing || []).map(key => missingNames[key] || key);
    const evidence = photos.filter(photo => materials.evidenceIds?.includes(photo.id));
    return `<details class="fold"><summary>第 ${e(entry.version)} 版 · ${e(actionNames[analysis.recommendation] || "核对意见")} <small>${time(entry.at)}</small></summary>
    <dl>${row("执行模式",modeNames[analysis.mode] || analysis.mode)}${row("当时申报件数",materials.damagedQuantity == null ? "待补充" : materials.damagedQuantity+" 件")}${row("当时附件",evidence.length+" 张")}${row("待补项目",missing.join("、") || "无")}${analysis.recommendation==="refund" ? row("当时建议退款",money(analysis.amountCents)) : ""}</dl>
    <p class="quote">${e(materials.description)}</p>${evidence.length?photoGrid(evidence):""}<p>${e(analysis.summary)}</p>
    ${analysis.question?`<p><b>当时追问</b>　${e(analysis.question)}</p>`:""}${analysis.fallbackReason?`<p>回退原因：${e(analysis.fallbackReason)}</p>`:""}
    ${analysisEvidence(analysis, true)}</details>`;
  }).join("");
  return `<details class="fold"><summary>历次核对记录 <small>${assessments.length} 次</small></summary>${snapshots}</details>`;
}
function photoGrid(photos) {
  if (!photos.length) return '<p class="muted">尚未上传图片凭证。</p>';
  return `<div class="photos">${photos
    .map((p) => {
      const url = String(p.url || "");
      if (!/^\/api\/evidence\/[a-zA-Z0-9_-]+$/.test(url)) return "";
      return `<a href="${e(url)}" target="_blank" rel="noopener"><img loading="lazy" src="${e(url)}" alt="${e(p.name)}"><span>${e(p.name)}</span>${p.quality ? `<small>清晰度初筛 · ${e(qualityNames[p.quality.label] || "待核对")}</small>` : "<small>未生成清晰度评分，请查看原图</small>"}</a>`;
    })
    .join("")}</div>`;
}
function photoInput(max) {
  return max
    ? `<label class="photo-field">图片凭证 <span>选填</span><input name="photos" type="file" accept="image/jpeg,image/png" multiple><small>每张最多 2 MB，本次可上传 ${max} 张 JPG 或 PNG。</small></label>`
    : '<p class="muted">图片凭证已达到 6 张上限。</p>';
}
function formShell(id, title, fields, action) {
  return `<form id="${id}"><header class="dialog-head"><h2>${title}</h2><button type="button" class="icon-btn" data-dismiss aria-label="关闭">${icon("close")}</button></header><div class="form-body">${fields}</div><footer class="dialog-foot"><p class="error" data-error role="alert"></p><div class="action-row"><button type="button" data-dismiss>取消</button><button class="primary">${action}</button></div></footer></form>`;
}
export function ticketForm(available, orderId) {
  const selected = available.find((o) => o.id === orderId) || available[0];
  const fields = `<label>关联订单<select name="orderId" required>${available.map((o) => `<option value="${e(o.id)}" ${selected === o ? "selected" : ""}>${e(o.product)} · ${e(o.id)}</option>`).join("")}</select></label>
  <label>破损数量 <span>选填</span><input name="damagedQuantity" type="number" min="1" max="${selected?.quantity || 1}" step="1" placeholder="暂时无法确认可留空"></label>
  <label>问题描述<textarea name="description" required minlength="2" maxlength="2000" rows="4" placeholder="例如：今天收货时，发现箱内有三颗苹果碰伤，申请部分退款。"></textarea></label>${photoInput(3)}`;
  return formShell("create-form", "新建售后工单", fields, "提交申请");
}
export function supplementForm(t) {
  return formShell(
    "supplement-form",
    "补充申请材料",
    `${t.analysis?.question ? `<p class="question"><b>助手追问</b>${e(t.analysis.question)}</p>` : ""}
  <label>本次补充说明 <span>选填</span><textarea name="description" maxlength="2000" rows="3" placeholder="请说明需要补充或更正的信息"></textarea></label>
  <label>核实后的破损数量 <span>选填</span><input name="damagedQuantity" type="number" min="1" max="${t.order.quantity}" step="1" value="${e(t.damagedQuantity)}"></label>${photoInput(Math.max(0, Math.min(3, 6 - t.evidence.length)))}`,
    "提交补充材料",
  );
}
export function decisionForm(t) {
  const canApprove = t.status === "in_review";
  return formShell(
    "decision-form",
    "填写复核决定",
    `<label>处理决定<select name="outcome">${canApprove ? '<option value="approve">同意退款</option>' : ""}<option value="reject">驳回申请</option></select></label>
  ${!canApprove ? '<p class="muted">顾客补齐材料后可核定退款。</p>' : ""}
  <label>核定退款金额（元）<input name="amount" type="number" required step="0.01" min="0.01" max="${t.order.totalCents / 100}" value="${canApprove && t.analysis?.amountCents ? (t.analysis.amountCents / 100).toFixed(2) : ""}" ${canApprove ? "" : "disabled"}></label>
  <label>处理说明<textarea name="note" rows="3" maxlength="2000" minlength="1" required placeholder="说明依据与处理结果，顾客可以看到此内容。"></textarea></label>`,
    "提交处理决定",
  );
}
export function confirmForm() {
  return formShell(
    "confirm-form",
    "确认结案",
    "<p>确认已经查看商家的处理决定？结案后，此工单的材料和处理记录将保留供查看。</p>",
    "确认结案",
  );
}



