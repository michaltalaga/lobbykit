// The browser bundles: what a page with no build step imports as it is (`<script type="module">`, from its own public folder) —
// dist/browser/lobbykit.js (the client, direct games, the test helpers' meeting place and timer) and, where the UI is built,
// dist/browser/lobbykit-ui.js (the Web Components). Trystero is split into a chunk of its own, loaded only once a direct game starts.
import { existsSync } from "node:fs";
import { build } from "esbuild";

const entryPoints = { lobbykit: "src/browser.ts" };
if (existsSync("src/ui/index.ts")) entryPoints["lobbykit-ui"] = "src/ui/index.ts";

await build({
    entryPoints,
    outdir: "dist/browser",
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    sourcemap: true,
    chunkNames: "chunks/[name]-[hash]",
    legalComments: "linked",
});
