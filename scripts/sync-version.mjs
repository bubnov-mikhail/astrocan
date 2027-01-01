import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = readFileSync(join(root, "VERSION"), "utf8").trim();

if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`VERSION must contain a semantic version, got: ${JSON.stringify(version)}`);
}

function updateJson(path, mutate) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  mutate(data);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

function replaceOnce(path, pattern, replacement) {
  const text = readFileSync(path, "utf8");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const normalized = text.replace(/\r\n/g, "\n");
  if (!pattern.test(normalized)) {
    throw new Error(`Could not update version in ${path}`);
  }
  const updated = normalized.replace(pattern, replacement);
  writeFileSync(path, newline === "\r\n" ? updated.replace(/\n/g, "\r\n") : updated);
}

updateJson(join(root, "package.json"), (pkg) => {
  pkg.version = version;
});

updateJson(join(root, "package-lock.json"), (lock) => {
  lock.version = version;
  if (lock.packages?.[""]) {
    lock.packages[""].version = version;
  }
});

updateJson(join(root, "src-tauri", "tauri.conf.json"), (conf) => {
  conf.version = version;
});

replaceOnce(
  join(root, "src-tauri", "Cargo.toml"),
  /^version = "[^"]+"/m,
  `version = "${version}"`,
);

replaceOnce(
  join(root, "src-tauri", "Cargo.lock"),
  /(\[\[package\]\]\nname = "astrocan"\nversion = ")[^"]+(")/,
  `$1${version}$2`,
);

console.log(`Version synced from VERSION: ${version}`);
