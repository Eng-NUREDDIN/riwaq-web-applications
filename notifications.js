const { redis, admin, log } = require("./infra");
const clients = new Map();
function listen(channel, q, r) {
  r.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  r.flushHeaders();
  const group = clients.get(channel) || new Set();
  clients.set(channel, group);
  group.add(r);
  r.write(": connected\n\n");
  const heartbeat = setInterval(() => r.write(": ping\n\n"), 15000);
  const expiry = setTimeout(
    () => r.end(),
    Math.max(1, q.user.exp * 1000 - Date.now()),
  );
  r.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    group.delete(r);
    if (!group.size) clients.delete(channel);
  });
}
module.exports = (api) => {
  api.get("/live/admin", admin, (q, r) => listen("admin", q, r));
  api.get("/live/mine", (q, r) => listen("owner:" + q.user.name, q, r));
};
module.exports.start = () => {
  const sub = redis.duplicate();
  sub.on("pmessage", (_, channel, data) => {
    for (const r of clients.get(channel) || [])
      r.write("data: " + data + "\n\n");
  });
  sub.psubscribe("admin", "owner:*").catch(() => log("subscription_error"));
  setInterval(
    () =>
      require("./orders")
        .recover()
        .catch(() => log("recovery_retry")),
    30000,
  );
};
