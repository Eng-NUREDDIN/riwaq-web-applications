const $ = (id) => document.getElementById(id);
let token,
  admin = false,
  page = 1,
  category = "",
  cart = new Map(),
  connection;
const notice = (t) => ($("notice").textContent = t);
const handle =
  (fn) =>
  async (...args) => {
    try {
      await fn(...args);
    } catch (e) {
      notice(e.message);
    }
  };
async function api(path, method = "GET", body) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const r = await fetch("/api/v1/" + path, { method, headers, body });
  $("node").textContent = "API · " + (r.headers.get("x-instance") || "—");
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
function element(parent, tag, text, fn) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (fn) node.onclick = handle(fn);
  parent.append(node);
  return node;
}
function row(parent, text) {
  const div = element(parent, "div", text);
  div.className = "row";
  return div;
}
function basket() {
  $("cart").replaceChildren();
  for (const [id, p] of cart)
    element(row($("cart"), p.name + " × " + p.count), "button", "حذف", () => {
      cart.delete(id);
      basket();
    });
  $("cartPanel").hidden = !cart.size;
}
async function catalog() {
  const list = await api(
    "products?page=" + page + "&category=" + encodeURIComponent(category),
  );
  const products = list;
  const box = $("catalog");
  box.replaceChildren();
  if (!products.length) element(box, "p", "لا توجد منتجات في هذه الصفحة.");
  for (const p of products) {
    const card = element(box, "article", "");
    const img = element(card, "img", "");
    img.loading = "lazy";
    img.src = "/api/v1/products/" + p.id + "/image";
    img.alt = p.name;
    element(card, "small", p.category);
    element(card, "h3", p.name);
    const availability = element(card, "div", "");
    element(card, "button", "تحقق من الكمية", async () => {
      const details = await api("products/" + p.id);
      availability.textContent = "المتوفر الآن · " + details.qty;
    });
    if (admin)
      element(card, "button", "تعديل", async () => {
        const name = prompt("اسم المنتج", p.name);
        if (!name) return;
        const category = prompt("التصنيف", p.category);
        if (!category) return;
        await api("products/" + p.id, "PATCH", { name, category });
        await catalog();
      });
    else
      element(card, "button", "أضف للسلة", async () => {
        if (!token) return notice("سجّل الدخول أولاً");
        const { qty } = await api("products/" + p.id);
        availability.textContent = "المتوفر الآن · " + qty;
        const count = (cart.get(p.id)?.count || 0) + 1;
        if (count > qty) return notice("لا تتوفر هذه الكمية");
        cart.set(p.id, { name: p.name, count });
        basket();
      });
  }
  $("prev").disabled = page === 1;
  $("next").disabled = list.length < 20;
  $("number").textContent = "صفحة " + page;
}
async function orders() {
  const list = await api("orders");
  const box = $("orders");
  box.replaceChildren();
  if (!list.length) element(box, "p", "لا توجد طلبات بعد.");
  for (const order of list) {
    const labels = {
      pending: "بانتظار الموافقة",
      approved: "مقبول",
      shipped: "تم الشحن",
    };
    const card = row(
      box,
      order.owner +
        " · " +
        order.id.slice(0, 8) +
        " · " +
        labels[order.status] +
        " · " +
        order.items.reduce((s, i) => s + i.qty, 0) +
        " قطعة",
    );
    card.title = order.id;
    if (admin && order.status !== "shipped")
      element(
        card,
        "button",
        order.status === "pending" ? "موافقة" : "شحن",
        async () => {
          await api("orders/" + order.id, "PATCH", {
            status: order.status === "pending" ? "approved" : "shipped",
          });
          await orders();
        },
      );
  }
}
async function subscribe() {
  const controller = new AbortController();
  connection = controller;
  while (!controller.signal.aborted) {
    try {
      const r = await fetch("/api/v1/live/" + (admin ? "admin" : "mine"), {
        headers: { Authorization: "Bearer " + token },
        signal: controller.signal,
      });
      if (r.status === 401) {
        $("live").textContent = "انتهت الجلسة، أعد الدخول";
        return;
      }
      if (!r.ok) throw Error();
      $("live").textContent = "● تحديث مباشر";
      await orders();
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.includes("data:")) await orders();
      }
    } catch {}
    $("live").textContent = "إعادة الاتصال…";
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
$("auth").onsubmit = handle(async (e) => {
  e.preventDefault();
  notice("");
  const data = Object.fromEntries(new FormData(e.target));
  if (e.submitter?.name === "register") await api("register", "POST", data);
  const session = await api("login", "POST", data);
  token = session.token;
  admin = session.role === "admin";
  e.target.reset();
  e.target.hidden = true;
  e.target.style.display = "none";
  $("session").hidden = false;
  $("identity").textContent = data.name;
  $("management").hidden = !admin;
  $("tracking").hidden = false;
  $("heading").textContent = admin ? "لوحة الطلبات" : "طلباتي";
  subscribe();
  await catalog();
});
$("logout").onclick = () => {
  connection?.abort();
  location.reload();
};
$("add").onsubmit = handle(async (e) => {
  e.preventDefault();
  await api("products", "POST", new FormData(e.target));
  e.target.reset();
  page = 1;
  category = "";
  $("search").reset();
  await catalog();
});
$("buy").onclick = handle(async () => {
  $("buy").disabled = true;
  try {
    await api("orders", "POST", {
      items: [...cart].map(([id, p]) => ({ id, qty: p.count })),
    });
    cart.clear();
    basket();
    notice("تم تسجيل طلبك");
    await orders();
    await catalog();
  } finally {
    $("buy").disabled = false;
  }
});
$("search").onsubmit = handle((e) => {
  e.preventDefault();
  page = 1;
  category = new FormData(e.target).get("category");
  return catalog();
});
$("prev").onclick = handle(() => {
  page--;
  return catalog();
});
$("next").onclick = handle(() => {
  page++;
  return catalog();
});
handle(catalog)();
