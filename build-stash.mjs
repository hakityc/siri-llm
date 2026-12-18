import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { renderStash } from "./src/module.mjs";

const output = process.argv[2] ?? "Siri.LLM.local.stoverride";
const { outputFiles } = await build({ ...bundleOptions, write: false });
const payloads = Object.fromEntries(outputFiles.map(file => [basename(file.path, ".js").slice("SiriLLM.".length), file.text]));
const date = new Date().toISOString().slice(0, 10);
const version = JSON.parse(bundleOptions.define.__SIRI_LLM_VERSION__);
writeFileSync(output, renderStash({ version, date, payloads }));
console.log(output);
