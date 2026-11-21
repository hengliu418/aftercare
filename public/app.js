import {
  escape as e,
  login,
  layout,
  queue,
  results,
  ordersView,
  blank,
} from "./view.js";
import {
  details,
  ticketForm,
  supplementForm,
  decisionForm,
  confirmForm,
} from "./case.js";

const app = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const notice = document.querySelector("#notice");
const state = {
  demo: false,
  user: null,
  tickets: [],
  orders: [],
  ticket: null,
  filter: "all",
  search: "",
};
let sequence = 0;
let writing = false;
let modalTicket = null;
let notificationTimer;
function notify(message) {
  notice.textContent = message;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => (notice.textContent = ""), 4200);
}
async function api(path, data) {
  let res;
  try {
    res = await fetch("/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: data === undefined ? {} : { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new Error("无法连接服务器，请检查网络后重试。");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) {
      state.user = null;
      state.ticket = null;
      if (dialog.open) dialog.close();
      app.innerHTML = login(state.demo);
      notify("登录已过期，请重新登录。");
    }
    const err = new Error(json.error || "请求未完成，请刷新后重试。");
    err.status = res.status;
    throw err;
  }
  return json;
}
function hashRoute() {
  let parts = location.hash.slice(1).split("/");
  if (parts[0] === "orders") return { view: "orders" };
  if (parts[0] === "tickets" && parts[1])
    return { view: "tickets", id: parts[1] };
  return { view: "tickets" };
}
async function render() {
  const token = ++sequence;
  if (!state.user) {
    app.innerHTML = login(state.demo);
    return;
  }
  const user = state.user;
  const { view, id } = hashRoute();
  if (dialog.open) dialog.close();
  app.setAttribute("aria-busy", "true");
  try {
    if (id) {
      const { ticket } = await api("tickets/" + encodeURIComponent(id));
      if (token !== sequence || user !== state.user) return;
      state.ticket = ticket;
      app.innerHTML = layout(user, view, details(ticket, user));
    } else {
      const [a, b] = await Promise.all([api("tickets"), api("orders")]);
      if (token !== sequence || user !== state.user) return;
      state.ticket = null;
      state.tickets = a.tickets;
      state.orders = b.orders;
      app.innerHTML = layout(
        user,
        view,
        view === "orders" ? ordersView(state) : queue(state),
      );
    }
  } catch (err) {
    if (token !== sequence || user !== state.user) return;
    app.innerHTML = layout(
      user,
      view,
      blank("暂时无法显示", err.message) +
        '<div class="recovery"><button data-refresh>重试</button><button data-nav="tickets">返回工单列表</button></div>',
    );
  } finally {
    if (token === sequence) app.removeAttribute("aria-busy");
  }
}
function navigate(path) {
  if (location.hash === "#" + path) render();
  else location.hash = path;
}
window.addEventListener("hashchange", async () => {
  await render();
  document.querySelector("#main")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
function openDialog(html) {
  modalTicket = state.ticket;
  dialog.innerHTML = html;
  dialog.showModal();
  dialog.querySelector("input:not([type=file]),select,textarea")?.focus();
}
function disableSubmit(form, on) {
  for (const b of form.querySelectorAll("button")) {
    b.disabled = on;
  }
  form.setAttribute("aria-busy", String(on));
  if (on) form.querySelector("[data-error]").textContent = "正在处理…";
}
function readPhotos(files, limit) {
  if (files.length > limit)
    throw new Error("本次最多可上传 " + limit + " 张图片。");
  return Promise.all(
    [...files].map((file) => {
      if (!["image/png", "image/jpeg"].includes(file.type))
        throw new Error("请使用 JPG 或 PNG 图片。");
      if (file.size > 2 * 1024 * 1024)
        throw new Error(file.name + " 超过 2 MB，请选择更小的图片。");
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve({ name: file.name, dataUrl: reader.result });
        reader.onerror = () => reject(new Error("读取图片失败，请重新选择。"));
        reader.readAsDataURL(file);
      });
    }),
  );
}
async function handleLogin(form, data) {
  const { user } = await api("login", data);
  state.user = user;
  state.search = "";
  state.filter = "all";
  state.ticket = null;
  history.replaceState(null, "", "#tickets");
  await render();
}
async function submitForm(form) {
  if (writing) return;
  writing = true;
  const error = form.querySelector("[data-error]");
  const data = new FormData(form);
  disableSubmit(form, true);
  try {
    if (form.id === "login-form") {
      await handleLogin(form, {
        username: data.get("username"),
        password: data.get("password"),
      });
      return;
    }
    let response;
    const t = modalTicket;
    const val = (n) => String(data.get(n) || "").trim();
    if (form.id === "create-form" || form.id === "supplement-form") {
      const isCreate = form.id === "create-form";
      const payload = { description: val("description") };
      if (val("damagedQuantity"))
        payload.damagedQuantity = Number(val("damagedQuantity"));
      const selected = form.elements.photos?.files || [];
      payload.photos = await readPhotos(
        selected,
        isCreate ? 3 : Math.min(3, 6 - t.evidence.length),
      );
      if (isCreate) {
        payload.orderId = val("orderId");
        response = await api("tickets", payload);
      } else {
        payload.version = t.version;
        response = await api(
          "tickets/" + encodeURIComponent(t.id) + "/supplement",
          payload,
        );
      }
    } else if (form.id === "decision-form") {
      const outcome = val("outcome");
      response = await api(
        "tickets/" + encodeURIComponent(t.id) + "/decision",
        {
          version: t.version,
          outcome,
          amountCents:
            outcome === "approve" ? Math.round(Number(val("amount")) * 100) : 0,
          note: val("note"),
        },
      );
    } else if (form.id === "confirm-form") {
      response = await api("tickets/" + encodeURIComponent(t.id) + "/confirm", {
        version: t.version,
      });
    } else {
      return;
    }
    dialog.close();
    notify(
      {
        "create-form": "工单已提交",
        "supplement-form": "材料已补充",
        "decision-form": "处理决定已保存",
        "confirm-form": "工单已结案",
      }[form.id],
    );
    navigate("tickets/" + encodeURIComponent(response.ticket.id));
  } catch (err) {
    error.textContent =
      err.status === 409
        ? err.message + " 请关闭窗口并刷新工单后重试。"
        : err.message;
  } finally {
    writing = false;
    disableSubmit(form, false);
  }
}
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (
    ![
      "login-form",
      "create-form",
      "supplement-form",
      "decision-form",
      "confirm-form",
    ].includes(form.id)
  )
    return;
  event.preventDefault();
  submitForm(form);
});
document.addEventListener("input", (event) => {
  if (event.target.name === "search") {
    state.search = event.target.value;
    document.querySelector("#results").innerHTML = results(state);
  }
});
document.addEventListener("change", (event) => {
  const { name, value, form } = event.target;
  if (name === "orderId" && form?.id === "create-form") {
    const order = state.orders.find((o) => o.id === value);
    if (order) form.elements.damagedQuantity.max = order.quantity;
  }
  if (name === "outcome" && form?.id === "decision-form") {
    form.elements.amount.disabled = value === "reject";
  }
});
dialog.addEventListener("cancel", (event) => {
  if (writing) event.preventDefault();
});
document.addEventListener("click", async (event) => {
  const b = event.target.closest("button");
  if (!b || writing) return;
  const d = b.dataset;
  try {
    if (d.nav) {
      navigate(d.nav);
      return;
    }
    if (d.ticket) {
      navigate("tickets/" + encodeURIComponent(d.ticket));
      return;
    }
    if ("refresh" in d) {
      render();
      return;
    }
    if (d.filter) {
      state.filter = d.filter;
      app.innerHTML = layout(state.user, "tickets", queue(state));
      document.querySelector('[data-filter="' + d.filter + '"]').focus();
      return;
    }
    if ("dismiss" in d) {
      dialog.close();
      return;
    }
    if (d.demo) {
      const form = document.querySelector("#login-form");
      form.elements.username.value = d.demo;
      form.elements.password.value =
        d.demo === "merchant" ? "DemoShop2026!" : "DemoBuyer2026!";
      form.requestSubmit();
      return;
    }
    if ("logout" in d) {
      await api("logout", {});
      state.user = null;
      state.ticket = null;
      state.tickets = [];
      state.orders = [];
      history.replaceState(null, "", location.pathname + location.search);
      await render();
      notify("已退出登录");
      return;
    }
    if ("demoOrder" in d) {
      b.disabled = true;
      try {
        await api("orders/demo", {});
        await render();
        notify("演示订单已生成");
      } finally {
        b.disabled = false;
      }
      return;
    }
    if ("create" in d) {
      const orders = state.orders.filter(
        (o) => !state.tickets.some((t) => t.orderId === o.id),
      );
      if (!orders.length) {
        notify(
          state.demo
            ? "暂无可申请的订单，可在我的订单中生成演示订单。"
            : "暂无可申请的订单。",
        );
        navigate("orders");
        return;
      }
      openDialog(ticketForm(orders, d.create));
      return;
    }
    if ("supplement" in d) {
      openDialog(supplementForm(state.ticket));
      return;
    }
    if ("decision" in d) {
      openDialog(decisionForm(state.ticket));
      return;
    }
    if ("confirm" in d) {
      openDialog(confirmForm());
      return;
    }
  } catch (err) {
    notify(err.message);
  }
});
async function init() {
  try {
    const config = await api("config");
    state.demo = config.demo;
    try {
      state.user = (await api("me")).user;
    } catch (err) {
      if (err.status !== 401) throw err;
    }
    await render();
  } catch (err) {
    app.innerHTML = `<main id="main" class="initial"><h1>连接失败</h1><p>${e(err.message)}</p><button id="retry">重新连接</button></main>`;
    document.querySelector("#retry").onclick = init;
  }
}
init();
