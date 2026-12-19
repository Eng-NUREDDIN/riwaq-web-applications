const { execFileSync } = require("node:child_process");
process.chdir(__dirname);
function docker(...args) {
  execFileSync("docker", args, { stdio: "inherit" });
}
try {
  docker("version", "--format", "{{.Server.Version}}");
  if (!require("node:fs").existsSync(".env")) require("./generate-env");
  docker("compose", "config", "--quiet");
  docker("compose", "build", "api1", "warehouse");
  docker("compose", "up", "-d", "--wait", "--wait-timeout", "240");
  docker("compose", "ps");
  console.log(
    "Store http://127.0.0.1:3100/  |  Inbox http://127.0.0.1:8025/  |  Dashboard http://127.0.0.1:3200/d/campus",
  );
} catch (e) {
  console.error(
    "Startup incomplete. Check the Docker Desktop Linux engine, available ports, network and service health.",
  );
  process.exitCode = 1;
}
