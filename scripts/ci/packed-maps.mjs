// Every source map npm would publish points at sources it publishes too, or holds them itself (sourcesContent): a map that points at a
// file left out of the package has each consumer's tools warn of it ("points to missing source files") and an editor's "Go to definition"
// land nowhere. Run after the build: `node scripts/ci/packed-maps.mjs`. It reads the package as `npm pack --dry-run` lists it.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";

const [packed] = JSON.parse(execSync("npm pack --dry-run --json --ignore-scripts", { encoding: "utf8" }));
const files = new Set(packed.files.map(file => file.path));

const missing = [];
let maps = 0;
for (const file of files) {
    if (!file.endsWith(".map")) continue;
    maps++;
    const map = JSON.parse(readFileSync(file, "utf8"));
    map.sources.forEach((source, i) => {
        if (map.sourcesContent?.[i] != null) return;
        const path = posix.normalize(posix.join(posix.dirname(file), map.sourceRoot ?? "", source));
        if (!files.has(path)) missing.push(`${file}: ${source}`);
    });
}

if (missing.length > 0) {
    console.error(`${missing.length} sources of the published source maps are not published:\n  ${missing.join("\n  ")}`);
    process.exit(1);
}
console.log(`The ${maps} published source maps point only at published sources, or hold them.`);
