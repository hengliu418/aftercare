const paths = {
  mark: "M3 5h16v12h-6l-5 4v-4H3z M7 9h8 M7 12h5",
  inbox: "M3 13l3-8h12l3 8v6H3z M3 13h5l2 3h4l2-3h5",
  package: "M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 5 9-5 M12 12v9 M7 5l10 5",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  back: "M19 12H5m6 6-6-6 6-6",
  plus: "M12 5v14M5 12h14",
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  logout: "M12 4H5v16h7 M10 12h11m-4-4 4 4-4 4",
  chevron: "M9 6l6 6-6 6",
  ticket: "M4 5h16v5a2 2 0 0 0 0 4v5H4v-5a2 2 0 0 0 0-4z M15 5v2m0 3v2m0 3v2",
  check: "M5 12l4 4L19 6",
  close: "M6 6l12 12M18 6L6 18",
  refresh: "M20 10a8 8 0 1 0-1 7 M20 4v6h-6",
  file: "M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6",
  upload: "M12 16V3m-5 5 5-5 5 5 M4 16v5h16v-5",
  layers: "M3 7l9-4 9 4-9 5z M3 12l9 5 9-5 M3 17l9 5 9-5",
  clock: "M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M12 7v5l3 2",
};
export function icon(name, size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
}
export const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const money = (cents) =>
  typeof cents === "number"
    ? new Intl.NumberFormat("zh-CN", {
        style: "currency",
        currency: "CNY",
      }).format(cents / 100)
    : "—";
export function time(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.valueOf())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}
export const statuses = {
  needs_info: "待补材料",
  in_review: "待商家复核",
  resolved: "待顾客确认",
  closed: "已结案",
};
export function statusChip(status) {
  return `<span class="chip ${Object.hasOwn(statuses, status) ? status : ""}"><i></i>${escape(statuses[status] || status)}</span>`;
}
export const brand = () =>
  `<span class="brand">${icon("mark", 31)}<span>回单</span></span>`;
export function blank(title, body) {
  return `<div class="blank">${icon("inbox", 30)}<strong>${escape(title)}</strong><p>${escape(body)}</p></div>`;
}
export function row(k, v) {
  return `<div class="pair"><dt>${escape(k)}</dt><dd>${escape(v)}</dd></div>`;
}
export function login(demo) {
  return `<main id="main" class="login-wrap"><section class="login-story">${brand()}<div class="story-body"><h1>售后工单工作台</h1><p>处理到货破损申请，核对凭证，跟进售后进度。</p>
  <div class="receipt" aria-label="工单处理流程"><div class="receipt-top">${icon("ticket", 25)}<b>工单处理流程</b></div><ol><li>顾客提交申请<span>订单与凭证</span></li><li>助手核对材料<span>规则与建议</span></li><li>商家复核决定<span>审核与反馈</span></li><li>顾客确认结案<span>处理记录</span></li></ol></div></div></section>
  <section class="login-panel"><div class="login-inner"><h2>登录工作台</h2><p class="muted">使用顾客或商家账号继续。</p>
  <form id="login-form"><label>账号<input name="username" required maxlength="100" autocomplete="username" placeholder="输入账号"></label><label>密码<input name="password" required type="password" maxlength="256" autocomplete="current-password" placeholder="输入密码"></label>
  <p class="error" data-error role="alert"></p><button class="primary wide">登录 ${icon("arrow")}</button></form>
  ${demo ? `<div class="demo-login"><h3>演示账号</h3><div class="action-row"><button data-demo="customer">顾客体验 ${icon("chevron", 15)}</button><button data-demo="merchant">商家体验 ${icon("chevron", 15)}</button></div></div>` : ""}
  </div></section></main>`;
}
export function layout(user, view, content) {
  const merchant = user.role === "merchant";
  return `<div class="shell"><aside class="sidebar">${brand()}<p class="scope">${merchant ? "商家工作台" : "顾客服务台"}</p><nav aria-label="主导航">
 ${[
   ["tickets", "inbox", merchant ? "工单队列" : "我的工单"],
   ["orders", "package", merchant ? "关联订单" : "我的订单"],
 ]
   .map(
     ([k, i, t]) =>
       `<button class="nav-item ${view === k ? "active" : ""}" ${view === k ? 'aria-current="page"' : ""} data-nav="${k}">${icon(i)}${t}</button>`,
   )
   .join("")}</nav>
 <div class="account"><div class="avatar">${escape([...user.name][0] || "用")}</div><div><b>${escape(user.name)}</b><small>${merchant ? "商家" : "顾客"}</small></div>
 <button class="icon-btn" data-logout aria-label="退出登录" title="退出登录">${icon("logout", 17)}</button></div></aside>
 <div class="work"><header class="topbar"><div class="mobile-brand">${brand()}</div><span class="crumb">售后工作台　/　<strong>${view === "orders" ? "订单" : "工单"}</strong></span><button class="refresh" data-refresh>${icon("refresh", 15)} 刷新</button></header>
 <main id="main" class="sheet" tabindex="-1">${content}</main></div></div>`;
}
export function queue(state) {
  const { user, tickets, filter, search } = state;
  const isCustomer = user.role === "customer";
  return `<div class="page-head"><div><h1>${isCustomer ? "我的工单" : "工单队列"}</h1><p>${isCustomer ? "跟进售后申请，查看材料和商家处理结果。" : "核对订单与凭证，复核售后处理建议。"}</p></div>
 ${isCustomer ? `<button class="primary" data-create>${icon("plus", 16)} 新建工单</button>` : ""}</div>
 <div class="tabs" aria-label="按工单状态筛选">${[["all", "全部工单"], ...Object.entries(statuses)].map(([k, t]) => `<button data-filter="${k}" aria-pressed="${filter === k}" class="${filter === k ? "selected" : ""}">${t}<span>${k === "all" ? tickets.length : tickets.filter((x) => x.status === k).length}</span></button>`).join("")}</div>
 <div class="tools"><label class="search">${icon("search", 16)}<input name="search" type="search" aria-label="搜索工单" placeholder="搜索商品、工单或订单号" value="${escape(search)}"></label></div>
 <div id="results">${results(state)}</div>`;
}
export function results({ tickets, filter, search }) {
  const q = search.trim().toLowerCase();
  const list = tickets.filter(
    (t) =>
      (filter === "all" || filter === t.status) &&
      [t.id, t.orderId, t.order?.product, t.description, t.customerName].some(
        (v) =>
          String(v ?? "")
            .toLowerCase()
            .includes(q),
      ),
  );
  if (!list.length)
    return blank(
      "没有符合条件的工单",
      q || filter !== "all"
        ? "换个关键词或选择其他状态。"
        : "新工单会显示在这里。",
    );
  return `<ul class="ticket-list">${list.map((t) => `<li><button class="ticket-row" data-ticket="${escape(t.id)}"><div class="ticket-main"><small>${escape(t.id)}</small><b>${escape(t.order?.product || t.orderId)}</b><span class="clip">${escape(t.description)}</span></div><div class="ticket-stat">${statusChip(t.status)}</div><div class="ticket-meta"><span>${escape(t.customerName)}</span><small>${time(t.updatedAt)}</small></div>${icon("chevron", 17)}</button></li>`).join("")}</ul>`;
}
export function ordersView({ orders, tickets, user, demo }) {
  return `<div class="page-head"><div><h1>${user.role === "customer" ? "我的订单" : "关联订单"}</h1><p>核对商品、购买数量与实付金额。</p></div>${demo && user.role === "customer" ? "<button data-demo-order>生成演示订单</button>" : ""}</div>${
    !orders.length
      ? blank("暂无订单", "当前账号没有可查看的订单。")
      : `<div class="orders">${orders
          .map((o) => {
            const t = tickets.find((t) => t.orderId === o.id);
            return `<article class="order-row"><div><small>${escape(o.id)}</small><h3>${escape(o.product)}</h3><span class="muted">${escape(o.quantity)} 件 · ${escape(o.customerName)}</span></div><div class="order-actions"><strong>${money(o.totalCents)}</strong>${t ? `<button data-ticket="${escape(t.id)}">查看工单</button>` : user.role === "customer" ? `<button data-create="${escape(o.id)}">申请售后</button>` : ""}</div></article>`;
          })
          .join("")}</div>`
  }`;
}

