const stock = require("./stock"),
  upload = require("multer")({ limits: { fileSize: 2000000 } });
const { db, replica, redis, fail, admin } = require("./infra");
module.exports = (api) => {
  api.post("/products", admin, upload.single("image"), async (q, r) => {
    const { name, category, qty } = q.body || {};
    if (
      !name ||
      !category ||
      !Number.isInteger(+qty) ||
      +qty < 1 ||
      +qty > 1000000 ||
      q.file?.buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    )
      fail(400, "Provide name, category, qty and PNG");
    const id = crypto.randomUUID();
    await stock("Return", { items: [{ id, qty: +qty }] }, q.trace);
    await db.query(
      "INSERT INTO products(id,name,category,image) VALUES($1,$2,$3,$4)",
      [id, name, category, q.file.buffer],
    );
    r.status(201).json({ id });
  });
  api.patch("/products/:id", admin, async (q, r) => {
    const { name, category } = q.body || {};
    if (!name || !category) fail(400, "Missing name or category");
    const row = (
      await db.query(
        "UPDATE products SET name=$1,category=$2,version=version+1 WHERE id=$3 RETURNING id,version",
        [name, category, q.params.id],
      )
    ).rows[0];
    if (!row) fail(404, "Unknown product");
    await redis.del("product:" + row.id + ":" + (row.version - 1));
    r.json(row);
  });
  api.get("/products", async (q, r) => {
    const category = String(q.query.category || ""),
      page = Math.max(1, parseInt(q.query.page) || 1);
    const sql =
      "SELECT id,name,category FROM products WHERE category=$1 OR $1='' ORDER BY created DESC,id LIMIT 20 OFFSET $2";
    const args = [category, (page - 1) * 20];
    // Use the standby only when it has replayed all writes up to this request.
    const lsn = (await db.query("SELECT pg_current_wal_insert_lsn() AS pos"))
      .rows[0].pos;
    try {
      const ok = (
        await replica.query(
          "SELECT pg_last_wal_replay_lsn()>=$1::pg_lsn AS fresh",
          [lsn],
        )
      ).rows[0].fresh;
      if (ok) {
        const rows = (await replica.query(sql, args)).rows;
        return r.set("X-Read-From", "replica").json(rows);
      }
    } catch {}
    r.set("X-Read-From", "primary").json((await db.query(sql, args)).rows);
  });
  api.get("/products/:id/image", async (q, r) => {
    const row = (
      await db.query("SELECT image FROM products WHERE id=$1", [q.params.id])
    ).rows[0];
    if (!row) fail(404, "Unknown product");
    r.type("png").send(row.image);
  });
  api.get("/products/:id", async (q, r) => {
    const { id } = q.params;
    const meta = (
      await db.query("SELECT version FROM products WHERE id=$1", [id])
    ).rows[0];
    if (!meta) fail(404, "Unknown product");
    const key = "product:" + id + ":" + meta.version;
    const cached = await redis.get(key);
    const row = cached
      ? JSON.parse(cached)
      : (
          await db.query(
            "SELECT id,name,category,version FROM products WHERE id=$1",
            [id],
          )
        ).rows[0];
    if (!cached) await redis.set(key, JSON.stringify(row), "EX", 60);
    const { qty } = await stock("Get", { id }, q.trace);
    const tag = '"' + id + "-" + row.version + "-" + qty + '"';
    r.set({
      ETag: tag,
      "Cache-Control": "private, no-cache",
      "X-Cache": cached ? "HIT" : "MISS",
    });
    if (q.get("If-None-Match") === tag) return r.status(304).end();
    r.json({ ...row, qty, image: "/api/v1/products/" + id + "/image" });
  });
};
