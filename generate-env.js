const fs = require("fs"),
  random = () => require("crypto").randomBytes(24).toString("hex");
fs.writeFileSync(
  ".env",
  [
    "ADMIN_PASSWORD",
    "JWT_SECRET",
    "POSTGRES_PASSWORD",
    "MQ_PASSWORD",
    "GRAFANA_PASSWORD",
  ]
    .map((k) => k + "=" + random())
    .join("\n") + "\n",
  { flag: "wx", mode: 0o600 },
);
console.log("Created local .env. Keep it private.");
