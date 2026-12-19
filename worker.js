const { tx, log, instance } = require("./infra");
const { channel, publish } = require("./queue");
const smtp = require("nodemailer").createTransport({
  host: process.env.SMTP_HOST || "mailbox",
  port: Number(process.env.SMTP_PORT || 1025),
  secure: process.env.SMTP_TLS === "true",
  auth: process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    : undefined,
  connectionTimeout: 5000,
  socketTimeout: 10000,
});
async function run() {
  const ch = await channel();
  await ch.prefetch(1);
  await ch.consume("mail", async (msg) => {
    if (!msg) return;
    try {
      const data = JSON.parse(msg.content.toString());
      const { id, email, trace } = data;
      try {
        await tx(async (c) => {
          const result = await c.query(
            "INSERT INTO delivered(id,worker) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [id, instance],
          );
          if (result.rowCount)
            await smtp.sendMail({
              from: process.env.SMTP_FROM || "store@example.test",
              to: email,
              messageId: "<" + id + "@store.test>",
              subject: "Order received " + id,
              text: "تم استلام طلبك " + id + " وهو قيد المراجعة.",
            });
        });
        log("delivered", trace, { id });
      } catch {
        const attempt = Number(msg.properties.headers.attempt || 0) + 1;
        await publish(
          ch,
          attempt >= 4 ? "mail.dead" : "mail.retry",
          data,
          attempt,
        );
        log("delivery_failed", trace, { id, attempt });
      }
      ch.ack(msg);
    } catch {
      ch.nack(msg, false, true);
    }
  });
}
run().catch(() => process.exit(1));
