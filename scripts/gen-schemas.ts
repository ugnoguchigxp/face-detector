import fs from "node:fs";
import path from "node:path";
import {
	buildGeneratedFiles,
	serializeGeneratedFile,
} from "../shared/schemas/json-schemas";

const outDir = path.resolve(import.meta.dirname, "../shared/generated");
fs.mkdirSync(outDir, { recursive: true });
for (const [name, value] of Object.entries(buildGeneratedFiles())) {
	fs.writeFileSync(path.join(outDir, name), serializeGeneratedFile(value));
	console.log(`wrote shared/generated/${name}`);
}
