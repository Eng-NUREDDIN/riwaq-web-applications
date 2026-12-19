const express = require("express"),
  app = express(),
  prom = require("prom-client"),
  helmet = require("helmet");
const { instance, db, redis, log } = require("./infra");
const { init } = require("./users");
const duration = new prom.Histogram({
  name: "store_http_seconds",
  help: "Request latency",
  labelNames: ["code", "instance"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
app.set("trust proxy", 1);
for (const code of ["500", "503"]) duration.zero({ code, instance });
prom.collectDefaultMetrics();
app.use(
  helmet({
    strictTransportSecurity: false,
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
  }),
);
app.get("/metrics", async (q, r) =>
  r.type(prom.register.contentType).send(await prom.register.metrics()),
);
app.get("/health", async (q, r) => {
  await db.query("SELECT 1");
  await redis.ping();
  r.json({ instance });
});
app.use((q, r, next) => {
  const id = q.get("x-correlation-id");
  q.trace = id && /^[a-f0-9-]{36}$/i.test(id) ? id : crypto.randomUUID();
  r.set({
    "X-Correlation-ID": q.trace,
    "X-Instance": instance,
    "Cache-Control": "no-store",
  });
  const stop = duration.startTimer();
  r.on("finish", () => {
    stop({ code: String(r.statusCode), instance });
    log("http", q.trace, {
      method: q.method,
      route: q.route?.path,
      status: r.statusCode,
    });
  });
  next();
});
const swagger = require("swagger-ui-express");
app.use(
  "/docs",
  swagger.serve,
  swagger.setup(require("./docs"), { swaggerOptions: { validatorUrl: null } }),
);
app.use(express.static("public"));
app.use(express.json({ limit: "80kb" }));
const api = express.Router();
app.use("/api/v1", api);
for (const name of ["users", "products", "orders", "notifications"])
  require("./" + name)(api);
app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => {
  const code =
    err.status ||
    (err.name === "MulterError" || err.code === "22P02" ? 400 : 500);
  log("error", req.trace, { code });
  res
    .status(code)
    .json({ error: code === 500 ? "Service error" : err.message });
});
async function start() {
  await db.query(require("fs").readFileSync("schema.sql", "utf8"));
  await init();
  require("./notifications").start();
  require("./queue").relay();
  app.listen(3100, "0.0.0.0");
}
if (require.main === module)
  start().catch((e) => {
    log("startup_error", null, { code: e.code });
    process.exit(1);
  });
module.exports = app;
