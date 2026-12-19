const amqp = require("amqplib");
const { tx, log } = require("./infra");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function channel() {
  const connection = await amqp.connect({
    hostname: process.env.MQ || "broker",
    username: "store",
    password: process.env.MQ_PASSWORD,
    heartbeat: 10,
  });
  connection.on("error", () => log("broker_error"));
  connection.on("close", () => process.exit(1));
  const ch = await connection.createConfirmChannel();
  ch.on("error", () => process.exit(1));
  await ch.assertQueue("mail.dead", { durable: true });
  await ch.assertQueue("mail", { durable: true });
  await ch.assertQueue("mail.retry", {
    durable: true,
    messageTtl: 5000,
    deadLetterExchange: "",
    deadLetterRoutingKey: "mail",
  });
  return ch;
}
async function publish(ch, queue, payload, attempt = 0) {
  ch.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), {
    persistent: true,
    messageId: payload.id,
    correlationId: payload.trace,
    headers: { attempt },
  });
  await ch.waitForConfirms();
}
async function relay() {
  let ch;
  for (;;) {
    try {
      ch ??= await channel();
      const sent = await tx(async (c) => {
        const { rows } = await c.query(
          "SELECT * FROM events ORDER BY created LIMIT 10 FOR UPDATE SKIP LOCKED",
        );
        for (const row of rows) {
          await publish(ch, "mail", row.payload);
          await c.query("DELETE FROM events WHERE id=$1", [row.id]);
          log("published", row.payload.trace, { id: row.id });
        }
        return rows.length;
      });
      if (!sent) await sleep(350);
    } catch {
      log("relay_retry");
      await sleep(2000);
    }
  }
}
module.exports = { channel, publish, relay };
