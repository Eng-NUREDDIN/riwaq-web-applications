// Development-only test: isolated PostgreSQL, actual gRPC and an in-memory Redis double.
const { spawn } = require("node:child_process"),
  fs = require("fs"),
  os = require("os"),
  path = require("path");
const request = require("supertest"),
  assert = require("node:assert/strict");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "campus-"));
const preview = process.argv.includes("--preview");
const password = crypto.randomUUID();
Object.assign(process.env, {
  POSTGRES_PASSWORD: password,
  ADMIN_PASSWORD: password,
  JWT_SECRET: crypto.randomUUID(),

  PRIMARY: "127.0.0.1",
  REPLICA: "127.0.0.1",

  STOCK_DB: path.join(temp, "stock.db"),
});
require("ioredis");
const mock = require("ioredis-mock");
require.cache[require.resolve("ioredis")].exports = mock;
async function freePort() {
  const listener = require("node:net").createServer();
  await new Promise((resolve, reject) =>
    listener.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}
async function run() {
  const port = await freePort();
  process.env.PGPORT = String(port);
  let grpcPort = await freePort();
  while (grpcPort === port) grpcPort = await freePort();
  process.env.STOCK = process.env.BIND = "127.0.0.1:" + grpcPort;
  const Postgres = (await import("embedded-postgres")).default;
  const pg = new Postgres({
    databaseDir: path.join(temp, "pg"),
    port,
    user: "postgres",
    password,
    persistent: false,
    onLog: () => {},
    onError: console.error,
  });
  const { db, replica, redis } = require("./infra");
  let child;
  try {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase("store");
    if (process.argv.includes("--bench")) await require("./bench")();
    await db.query(fs.readFileSync("schema.sql", "utf8"));
    await require("./users").init();
    child = spawn("python", ["warehouse.py"], {
      env: { ...process.env, PYTHONPATH: process.env.PYTHONPATH || "../.libs" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await Promise.race([
      require("events").once(child.stdout, "data"),
      require("events")
        .once(child, "exit")
        .then(() => {
          throw Error("warehouse exited");
        }),
    ]);
    child.stdout.resume();
    if (preview) {
      const app = require("./index");
      require("./notifications").start();
      const server = app.listen(3110, "127.0.0.1", () =>
        console.log("Temporary preview at http://127.0.0.1:3110"),
      );
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 900000);
        process.once("SIGINT", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      server.close();
      return;
    }
    const http = request(require("./index"));
    const call = (method, url, token) =>
      http[method]("/api/v1/" + url).set("Authorization", "Bearer " + token);
    const login = async (name) => {
      if (name !== "admin")
        await call("post", "register")
          .send({
            name,
            password,
            email: name + "@example.test",
            role: "admin",
          })
          .expect(201);
      return (await call("post", "login").send({ name, password }).expect(200))
        .body.token;
    };
    const admin = await login("admin"),
      a = await login("Alice"),
      b = await login("Bob");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const { id } = (
      await call("post", "products", admin)
        .field("name", "Book")
        .field("category", "Books")
        .field("qty", "1")
        .attach("image", png, "book.png")
        .expect(201)
    ).body;
    const product = "products/" + id,
      read = () => call("get", product);
    const tag = (await read().expect(200)).headers.etag;
    await read().set("If-None-Match", tag).expect(304);
    await call("patch", product, admin)
      .send({ name: "New", category: "Edited" })
      .expect(200);
    assert.equal((await read()).body.name, "New");
    const buy = () =>
      call("post", "orders", a).send({ items: [{ id, qty: 1 }] });
    await db.query("ALTER TABLE orders ADD CONSTRAINT demo CHECK(false)");
    await buy().expect(500);
    await db.query("ALTER TABLE orders DROP CONSTRAINT demo");
    assert.equal((await read()).body.qty, 1);
    const results = await Promise.all(Array.from({ length: 20 }, buy));
    assert.equal(results.filter((x) => x.status === 201).length, 1);
    assert.equal(results.filter((x) => x.status === 409).length, 19);
    const order = "orders/" + results.find((x) => x.status === 201).body.id;
    await call("get", order, b).expect(403);
    await call("patch", order, a).send({ status: "approved" }).expect(403);
    await call("patch", order, admin).send({ status: "approved" }).expect(200);
    assert.equal((await call("get", order, a)).body.status, "approved");
    assert.equal((await db.query("SELECT * FROM events")).rowCount, 1);
    await http.get("/docs/").expect(200);
    console.log(
      "PASS PostgreSQL, gRPC compensation, last item 1/20, ownership, outbox, ETag, edit, Swagger",
    );
  } finally {
    child?.kill();
    await Promise.all([db.end(), replica.end()]);
    redis.disconnect();
    await pg.stop();
    if (preview) process.exit(0);
  }
}
// Fail explicitly if a native dependency ends without resolving startup.
const deadline = setTimeout(
  () => {
    console.error("Local startup timed out");
    process.exit(1);
  },
  preview ? 1000000 : 180000,
);
run()
  .finally(() => clearTimeout(deadline))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
