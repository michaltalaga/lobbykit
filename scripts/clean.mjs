// Empties dist/ before a build, so that nothing of an earlier build is published by mistake.
import { rmSync } from "node:fs";

rmSync(new URL("../dist", import.meta.url), { recursive: true, force: true });
