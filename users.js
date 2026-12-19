const jwt = require("jsonwebtoken"),
  crypto = require("crypto"),
  scrypt = require("util").promisify(crypto.scrypt);
const { redis, db, fail } = require("./infra");
const secret = process.env.JWT_SECRET;
async function add(name, password, email, role) {
  const salt = crypto.randomUUID(),
    key = await scrypt(password, salt, 32);
  return (
    await db.query(
      "INSERT INTO users VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [name, salt + ":" + key.toString("hex"), role, email],
    )
  ).rowCount;
}
module.exports = (api) => {
  api.post("/register", async (q, r) => {
    const { name, password, email } = q.body || {};
    if (
      typeof name !== "string" ||
      !/^[-\p{L}\p{N}_]{2,40}$/u.test(name) ||
      name === "admin" ||
      typeof password !== "string" ||
      password.length < 8 ||
      typeof email !== "string" ||
      !/^[-+.\w]+@[\w.-]+\.[a-z]{2,}$/i.test(email)
    )
      fail(400, "Check username, email and password (8+ characters)");
    if (!(await add(name, password, email, "customer")))
      fail(409, "Name taken");
    r.status(201).json({ name });
  });
  api.post("/login", async (q, r) => {
    const { name, password } = q.body || {};
    const key = "attempt:" + q.ip + ":" + Math.floor(Date.now() / 60000);
    const result = await redis.multi().incr(key).expire(key, 65).exec();
    if (result[0][1] > 12) fail(429, "Try later");
    const user =
      typeof name === "string" &&
      (await db.query("SELECT * FROM users WHERE name=$1", [name])).rows[0];
    if (!user || typeof password !== "string") fail(401, "Invalid login");
    const [salt, hash] = user.hash.split(":");
    if (
      !crypto.timingSafeEqual(
        await scrypt(password, salt, 32),
        Buffer.from(hash, "hex"),
      )
    )
      fail(401, "Invalid login");
    r.json({
      role: user.role,
      token: jwt.sign({ name, role: user.role }, secret, { expiresIn: "1h" }),
    });
  });
  api.use((q, r, next) => {
    if (q.method === "GET" && /^\/products(\/|$)/.test(q.path)) return next();
    try {
      q.user = jwt.verify(
        (q.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { algorithms: ["HS256"] },
      );
    } catch {
      fail(401, "Login required");
    }
    next();
  });
};
module.exports.init = async () => {
  if (!secret || secret.length < 32 || !process.env.ADMIN_PASSWORD)
    throw Error("Missing secrets");
  await add("admin", process.env.ADMIN_PASSWORD, "admin@example.test", "admin");
};
