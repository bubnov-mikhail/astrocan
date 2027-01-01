import { spawnSync } from "node:child_process";

const candidates = process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
const args = process.argv.slice(2);

for (const command of candidates) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error?.code === "ENOENT") {
    continue;
  }
  process.exit(result.status ?? 1);
}

console.error("Python 3 was not found");
process.exit(1);
