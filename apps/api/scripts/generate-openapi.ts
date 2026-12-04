import fs from "fs";
import path from "path";
import { createApp } from "../src/app";
import { buildOpenApiSpec } from "../src/openapi/spec-builder";

const app = createApp();
const spec = buildOpenApiSpec(app);

const outDir = path.resolve(__dirname, "../docs/openapi");
fs.mkdirSync(outDir, { recursive: true });

const outFile = path.join(outDir, "openapi.v1.json");
fs.writeFileSync(outFile, `${JSON.stringify(spec, null, 2)}\n`, "utf8");

const pathCount = Object.keys(spec.paths).length;
let operationCount = 0;
for (const p of Object.values(spec.paths)) {
  operationCount += Object.keys(p).length;
}

console.log(`Generated OpenAPI 3.1 spec: ${outFile} (${pathCount} paths, ${operationCount} operations)`);
