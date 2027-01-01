import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const clips = [
  "moon-focus.mp4",
  "moon-region.mp4",
  "moon-full.mp4",
  "moon-close.mp4",
  "jupiter.mp4",
  "saturn-drift.mp4",
  "mars.mp4",
  "star-live.mp4",
];

for (const clip of clips) {
  const path = join(root, "public", "debug-media", clip);
  if (!existsSync(path) || statSync(path).size < 1000) {
    throw new Error(`Debug clip is missing from the release build: public/debug-media/${clip}`);
  }
}
