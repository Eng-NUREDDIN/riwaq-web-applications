// Isolated HTTP benchmark. No live orders or indexes are modified.
const { Pool } = require("pg"),
  assert = require("node:assert/strict"),
  http = require("node:http");
async function run() {
  const pool = new Pool({
    host: process.env.PRIMARY || "primary",
    user: "postgres",
    database: "store",
    password: process.env.POSTGRES_PASSWORD,
    max: 8,
  });
  const table =
    "benchmark_" + require("node:crypto").randomBytes(6).toString("hex");
  const query =
    "SELECT id,owner,created,items FROM " +
    table +
    " WHERE owner=$1 ORDER BY created DESC LIMIT 20";
  const server = http.createServer(async (req, res) => {
    try {
      const owner = Number(req.url.slice(1));
      const result = await pool.query(query, [owner]);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(result.rows));
    } catch {
      res.writeHead(500).end();
    }
  });
  try {
    await pool.query(
      "CREATE UNLOGGED TABLE " +
        table +
        " AS SELECT n AS id,n%1000 AS owner,now()-n*interval '1 sec' AS created, jsonb_build_array(jsonb_build_object('id',n%37,'qty',1)) AS items FROM generate_series(1,300000) n",
    );
    await pool.query("ANALYZE " + table);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port + "/";
    for (const phase of ["before", "after"]) {
      if (phase === "after")
        await pool.query("CREATE INDEX ON " + table + "(owner,created DESC)");
      console.log(
        phase,
        (await pool.query("EXPLAIN (ANALYZE,BUFFERS) " + query, [7])).rows
          .map((x) => x["QUERY PLAN"])
          .join("\n"),
      );
      const times = [];
      await Promise.all(
        Array.from({ length: 8 }, async (_, i) => {
          for (let j = -2; j < 40; j++) {
            const t = performance.now();
            const response = await fetch(url + (i * 40 + j + 10));
            assert(response.ok);
            assert.equal((await response.json()).length, 20);
            if (j >= 0) times.push(performance.now() - t);
          }
        }),
      );
      times.sort((a, b) => a - b);
      console.log(
        phase,
        "320 HTTP requests ms",
        ...[50, 95, 99].map(
          (n) =>
            "p" +
            n +
            "=" +
            times[Math.ceil((n * times.length) / 100) - 1].toFixed(3),
        ),
      );
    }
  } finally {
    server.close();
    await pool.query("DROP TABLE IF EXISTS " + table);
    await pool.end();
  }
}
module.exports = run;
if (require.main === module)
  run().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
