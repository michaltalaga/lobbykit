import { defineConfig } from "vitest/config";

// The browser's side — the client, the room, direct games, the screens — runs in Node (the screens' tests in jsdom, said in each); the
// server's in Cloudflare's own runtime, locally (test/server/vitest.config.ts).
export default defineConfig({
    test: {
        projects: [
            { test: { name: "client", include: ["test/**/*.test.ts"], exclude: ["test/server/**"], environment: "node" } },
            "./test/server/vitest.config.ts",
        ],
    },
});
