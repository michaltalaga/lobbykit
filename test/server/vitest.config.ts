import path from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// lobbykit's server, run in Cloudflare's own runtime (workerd), locally: a stand-in game's Worker (worker.ts), its two Durable Objects,
// with the identity a page types (IDENTITY "name") and an admin.
export default defineConfig({
    plugins: [cloudflareTest({ wrangler: { configPath: path.join(import.meta.dirname, "wrangler.jsonc") } })],
    test: { name: "server", root: import.meta.dirname, include: ["**/*.test.ts"] },
});
