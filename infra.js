const { Pool } = require("pg"),
  Redis = require("ioredis"),
  os = require("os");
const instance = os.hostname();
const pool = (host) =>
  new Pool({
    host,
    database: "store",
    user: "postgres",
    password: process.env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 3000,
    statement_timeout: 8000,
  });
const db = pool(process.env.PRIMARY || "primary"),
  replica = pool(process.env.REPLICA || "replica");
const redis = new Redis(process.env.REDIS_URL || "redis://cache:6379", {
  maxRetriesPerRequest: 1,
});
const log = (event, trace, detail = {}) =>
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      instance,
      event,
      trace,
      ...detail,
    }),
  );
async function tx(fn) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const value = await fn(c);
    await c.query("COMMIT");
    return value;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const admin = (q, r, next) =>
  q.user.role === "admin" ? next() : fail(403, "Admin only");
module.exports = { instance, db, replica, redis, log, tx, fail, admin };
