// Bundle the local JSON import for the dashboard editor. No network or npm.
import { readFileSync } from "node:fs";
import data from "../data/anthropic.json" with { type: "json" };

const source = readFileSync(new URL("./worker.mjs", import.meta.url), "utf8");
const jsonImport = /^import data from "\.\.\/data\/anthropic\.json" with \{ type: "json" \};$/m;
if (!jsonImport.test(source)) throw new Error("Expected worker JSON import not found");
const snapshot = JSON.stringify({ crawlers: data.crawlers });
process.stdout.write(source.replace(jsonImport, () => `const data = ${snapshot};`));
