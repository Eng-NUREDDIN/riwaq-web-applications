const stock = require("./stock");
const { db, tx, redis, admin, fail, log } = require("./infra");
async function release(id, trace) {
  await stock("Return", { key: id }, trace);
  await db.query("DELETE FROM pending WHERE id=$1", [id]);
}
module.exports = (api) => {
  api.post("/orders", async (q, r) => {
    const items = q.body?.items,
      id = crypto.randomUUID(),
      owner = q.user.name;
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      items.some(
        (i) =>
          typeof i?.id !== "string" ||
          !Number.isInteger(i.qty) ||
          i.qty < 1 ||
          i.qty > 1000000,
      )
    )
      fail(400, "Invalid items");
    await db.query("INSERT INTO pending(id) VALUES($1)", [id]);
    try {
      await stock("Reserve", { key: id, items }, q.trace);
      await tx(async (c) => {
        await c.query("INSERT INTO orders(id,owner,items) VALUES($1,$2,$3)", [
          id,
          owner,
          JSON.stringify(items),
        ]);
        const { email } = (
          await c.query("SELECT email FROM users WHERE name=$1", [owner])
        ).rows[0];
        await c.query("INSERT INTO events(id,payload) VALUES($1,$2)", [
          id,
          { id, email, trace: q.trace },
        ]);
        await c.query("DELETE FROM pending WHERE id=$1", [id]);
      });
    } catch (e) {
      if (e.status === 409)
        await db.query("DELETE FROM pending WHERE id=$1", [id]);
      else if (
        !e.status &&
        (await db.query("SELECT id FROM pending WHERE id=$1", [id])).rowCount
      )
        await release(id, q.trace).catch(() =>
          log("release_deferred", q.trace),
        );
      throw e;
    }
    redis
      .publish("admin", JSON.stringify({ id, status: "pending" }))
      .catch(() => log("broadcast_failed", q.trace));
    r.status(201).json({ id, status: "pending" });
  });
  api.get("/orders", async (q, r) => {
    const limit = 50,
      offset = Math.max(0, (parseInt(q.query.page) || 1) - 1) * limit;
    const adminView = q.user.role === "admin";
    const sql = adminView
      ? "SELECT * FROM orders ORDER BY created DESC LIMIT 50 OFFSET $1"
      : "SELECT * FROM orders WHERE owner=$2 ORDER BY created DESC LIMIT 50 OFFSET $1";
    r.json(
      (await db.query(sql, adminView ? [offset] : [offset, q.user.name])).rows,
    );
  });
  api.get("/orders/:id", async (q, r) => {
    const row = (
      await db.query("SELECT * FROM orders WHERE id=$1", [q.params.id])
    ).rows[0];
    if (!row) fail(404, "Unknown order");
    if (row.owner !== q.user.name && q.user.role !== "admin")
      fail(403, "Private order");
    r.json(row);
  });
  api.patch("/orders/:id", admin, async (q, r) => {
    const status = q.body?.status;
    if (!["approved", "shipped"].includes(status)) fail(400, "Invalid status");
    const row = (
      await db.query(
        "UPDATE orders SET status=$1 WHERE id=$2 RETURNING owner,id,status",
        [status, q.params.id],
      )
    ).rows[0];
    if (!row) fail(404, "Unknown order");
    await redis.publish("owner:" + row.owner, JSON.stringify(row));
    r.json(row);
  });
};
module.exports.recover = async () => {
  const rows = (
    await db.query(
      "SELECT id FROM pending WHERE created<now()-interval '2 minutes' LIMIT 20",
    )
  ).rows;
  for (const { id } of rows) await release(id, id);
};
