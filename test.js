const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const docker = (...args) =>
  execFileSync("docker", ["compose", ...args], {
    encoding: "utf8",
    timeout: 120000,
  }).trim();
const sql = (s) =>
  docker(
    "exec",
    "-T",
    "primary",
    "psql",
    "-U",
    "postgres",
    "-d",
    "store",
    "-At",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    s,
  );
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function eventually(fn, n = 45) {
  for (let i = 0; i < n; i++) {
    try {
      if (await fn()) return;
    } catch {}
    await wait(1000);
  }
  throw Error("Timed out: " + fn.toString().slice(0, 100));
}
const base = "http://127.0.0.1:3100";
const password = crypto.randomUUID();
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
async function api(
  path,
  token,
  body,
  expected = 200,
  method = body ? "POST" : "GET",
  headers = {},
) {
  if (token) headers.Authorization = "Bearer " + token;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const r = await fetch(base + "/api/v1/" + path, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(10000),
  });
  if (expected)
    assert.equal(
      r.status,
      expected,
      path + " expected " + expected + " got " + r.status,
    );
  return {
    code: r.status,
    data: r.status === 304 ? null : await r.json(),
    headers: r.headers,
  };
}
async function account(name) {
  if (name !== "admin")
    await api(
      "register",
      null,
      { name, password, email: name + "@example.test", role: "admin" },
      201,
    );
  return (
    await api("login", null, {
      name,
      password: name === "admin" ? process.env.ADMIN_PASSWORD : password,
    })
  ).data.token;
}
async function live(token, path) {
  const controller = new AbortController();
  const stream = await fetch(base + "/api/v1/live/" + path, {
    headers: { Authorization: "Bearer " + token },
    signal: controller.signal,
  });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  await reader.read();
  return async (id) => {
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      let text = "";
      while (!text.includes(id)) {
        const { value, done } = await reader.read();
        assert(!done);
        text += new TextDecoder().decode(value);
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}
const mailbox = async () =>
  (await (await fetch("http://127.0.0.1:8025/api/v1/messages")).json())
    .messages;
async function distribution() {
  const counts = {};
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      for (let i = 0; i < 50; i++) {
        const r = await fetch(base + "/api/v1/products?category=Paper");
        assert(r.ok);
        await r.json();
        const instance = r.headers.get("x-instance");
        assert(instance);
        counts[instance] = (counts[instance] || 0) + 1;
      }
    }),
  );
  console.log("500 responses", counts);
  return Object.keys(counts).length;
}
async function run() {
  await eventually(async () => (await fetch(base + "/health")).ok, 100);
  const admin = await account("admin"),
    a = await account("a" + Date.now()),
    b = await account("b" + Date.now());
  const add = async (qty) => {
    const f = new FormData();
    f.append("name", "Notebook");
    f.append("category", "Paper");
    f.append("qty", qty);
    f.append("image", new Blob([png], { type: "image/png" }), "book.png");
    return (await api("products", admin, f, 201)).data.id;
  };
  const id = await add(1),
    path = "products/" + id;
  const get = async () => api(path);
  await eventually(
    async () =>
      (await api("products?category=Paper&page=1")).headers.get(
        "x-read-from",
      ) === "replica",
  );
  const tag = (await get()).headers.get("etag");
  assert.equal((await get()).headers.get("x-cache"), "HIT");
  await api(path, null, null, 304, "GET", { "If-None-Match": tag });
  await api(path, admin, { name: "Edited", category: "Paper" }, 200, "PATCH");
  assert.equal(
    (await api(path, null, null, 200, "GET", { "If-None-Match": tag })).data
      .name,
    "Edited",
  );
  console.log("PASS replica / cache hit / ETag / immediate edit");
  const buy = (pid = id, code = 0) =>
    api("orders", a, { items: [{ id: pid, qty: 1 }] }, code);
  await api(
    "orders",
    a,
    {
      items: [
        { id, qty: 1 },
        { id, qty: 1 },
      ],
    },
    409,
  );
  const constraint = "test_" + id.replaceAll("-", "");
  sql(
    "ALTER TABLE orders ADD CONSTRAINT " +
      constraint +
      " CHECK (items->0->>'id' <> '" +
      id +
      "') NOT VALID",
  );
  try {
    await buy(id, 500);
  } finally {
    sql("ALTER TABLE orders DROP CONSTRAINT " + constraint);
  }
  assert.equal((await get()).data.qty, 1);
  console.log("PASS atomic rollback and gRPC compensation");
  await api("live/admin", a, null, 403);
  const newOrder = await live(admin, "admin"),
    change = await live(a, "mine");
  const workers = ["worker1", "worker2", "worker3"];
  docker("stop", ...workers);
  let winner;
  try {
    const results = await Promise.all(Array.from({ length: 20 }, () => buy()));
    assert.equal(results.filter((x) => x.code === 201).length, 1);
    assert.equal(results.filter((x) => x.code === 409).length, 19);
    winner = results.find((x) => x.code === 201);
    const ref = winner.data.id,
      order = "orders/" + ref;
    await newOrder(ref);
    assert.equal((await get()).data.qty, 0);
    await api(order, null, null, 401);
    await api(order, b, null, 403);
    await api(order, a, { status: "approved" }, 403, "PATCH");
    await api(order, admin, { status: "approved" }, 200, "PATCH");
    await change(ref);
    assert.equal((await api(order, a)).data.status, "approved");
    console.log("PASS 1/20, ownership, 401/403, live admin + customer streams");
    const extra = await add(8);
    for (let i = 0; i < 8; i++) await buy(extra, 201);
    await eventually(async () =>
      (
        await (await fetch("http://127.0.0.1:9090/api/v1/alerts")).json()
      ).data.alerts.some(
        (x) => x.labels.alertname === "MailBacklog" && x.state === "firing",
      ),
    );
    console.log("PASS MailBacklog firing");
  } finally {
    docker("start", ...workers);
  }
  await eventually(async () =>
    (await mailbox()).some((m) => m.Subject.includes(winner.data.id)),
  );
  // Wait until all three consumers are connected before measuring a fresh batch.
  await eventually(
    async () =>
      docker(
        "exec",
        "-T",
        "broker",
        "rabbitmqctl",
        "-q",
        "list_queues",
        "name",
        "consumers",
      )
        .split("\n")
        .some((x) => /^mail\s+3\s*$/.test(x)),
    20,
  );
  const fresh = await add(12);
  const messages = await Promise.all(
    Array.from({ length: 12 }, () => buy(fresh, 201)),
  );
  const ids = messages
    .map(({ data }) => {
      assert.match(data.id, /^[a-f0-9-]{36}$/);
      return "'" + data.id + "'";
    })
    .join(",");
  const batch = " FROM delivered WHERE id IN (" + ids + ")";
  await eventually(async () => Number(sql("SELECT count(*)" + batch)) === 12);
  const shares = sql("SELECT worker,count(*)" + batch + " GROUP BY worker");
  console.log("Workers sharing mail", shares);
  assert.equal(shares.split(/\r?\n/).length, 3);
  console.log("PASS three consumers delivered all 12 new messages");
  const trace = winner.headers.get("x-correlation-id");
  for (const group of [["warehouse"], workers, ["api1", "api2", "api3"]])
    assert(docker("logs", "--no-color", ...group).includes(trace));
  console.log("PASS local SMTP after restart; end-to-end trace", trace);
  assert.equal(await distribution(), 3);
  if (process.env.CI) {
    docker("stop", "mailbox");
    try {
      const doomed = await add(1);
      await buy(doomed, 201);
      await eventually(
        async () =>
          docker(
            "exec",
            "-T",
            "broker",
            "rabbitmqctl",
            "-q",
            "list_queues",
            "name",
            "messages",
          )
            .split("\n")
            .some((x) => /^mail\.dead\s+[1-9]/.test(x)),
        35,
      );
      console.log("PASS retry to DLQ after SMTP outage");
    } finally {
      docker("start", "mailbox");
    }
  }
  docker("stop", "api2");
  try {
    assert.equal(await distribution(), 2);
    await eventually(async () =>
      (
        await (await fetch("http://127.0.0.1:9090/api/v1/alerts")).json()
      ).data.alerts.some(
        (x) => x.labels.alertname === "InstanceDown" && x.state === "firing",
      ),
    );
    console.log("PASS failover and InstanceDown firing");
  } finally {
    docker("start", "api2");
  }
  docker("stop", "warehouse");
  try {
    for (let i = 0; i < 5; i++) await api(path, null, null, 503);
    await buy(id, 503);
    await eventually(async () =>
      (
        await (await fetch("http://127.0.0.1:9090/api/v1/alerts")).json()
      ).data.alerts.some(
        (x) => x.labels.alertname === "StoreErrors" && x.state === "firing",
      ),
    );
    console.log("PASS 503 + StoreErrors firing");
  } finally {
    docker("start", "warehouse");
  }
  await eventually(async () => (await get()).data.qty === 0);
  assert((await fetch(base + "/docs/")).ok);
  const gr = await fetch("http://127.0.0.1:3200/api/dashboards/uid/campus", {
    headers: {
      Authorization:
        "Basic " +
        Buffer.from("admin:" + process.env.GRAFANA_PASSWORD).toString("base64"),
    },
  });
  assert(gr.ok);
  for (let i = 0; i < 13; i++)
    await api("login", null, { name: "invalid", password }, 0);
  await api("login", null, { name: "invalid", password }, 429);
  console.log("PASS shared login throttle");
  console.log("PASS Grafana dashboard and Swagger");
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
