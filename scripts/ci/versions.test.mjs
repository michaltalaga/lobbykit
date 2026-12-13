// What a release publishes, and as which version. `node --test scripts/ci/*.test.mjs`, which `npm run check` runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { seriesOf, ships, tagsOf, VERSION_FILE, versionFor } from "./versions.mjs";

const tags = (...pairs) => new Map(pairs);
const changed = (...paths) => () => paths;

test("a change to what is shipped takes the next patch of the series", () => {
    const released = tags(["v0.1.1", "a"], ["v0.1.2", "b"]);
    assert.equal(versionFor([0, 1], released, "c", changed("src/room/RoomCore.ts")), "0.1.3");
});

test("patches are counted as numbers", () => {
    const released = tags(["v0.1.9", "a"], ["v0.1.10", "b"]);
    assert.equal(versionFor([0, 1], released, "c", changed("src/room/RoomCore.ts")), "0.1.11");
});

test("what changed is counted from the newest release", () => {
    const released = tags(["v0.1.2", "b"], ["v0.1.1", "a"]);
    const sinceB = at => (at === "b" ? [] : ["src/room/RoomCore.ts"]);
    assert.equal(versionFor([0, 1], released, "c", sinceB), null);
});

test("what is not shipped releases nothing", () => {
    const released = tags(["v0.1.1", "a"]);
    const notShipped = changed("test/room/RoomCore.test.ts", ".github/workflows/ci.yml", "scripts/ci/versions.mjs", "vitest.config.ts", "tsconfig.json", ".gitignore");
    assert.equal(versionFor([0, 1], released, "b", notShipped), null);
});

test("the sources, the build, the manifest, the lock file, the README and the licence release it", () => {
    const released = tags(["v0.1.1", "a"]);
    for (const file of ["src/ui/LobbyScreen.ts", "scripts/bundle.mjs", "tsconfig.build.json", "package.json", "package-lock.json", "README.md", "LICENSE"]) {
        assert.ok(ships(file), file);
        assert.equal(versionFor([0, 1], released, "b", changed(file)), "0.1.2", file);
    }
});

test("version.txt changed releases it, and a new series starts at its .0", () => {
    const released = tags(["v0.1.4", "a"]);
    assert.equal(versionFor([0, 2], released, "b", changed(VERSION_FILE)), "0.2.0");
    assert.equal(versionFor([1, 0], released, "b", changed(VERSION_FILE)), "1.0.0");
});

test("a series below the newest release is refused", () => {
    const released = tags(["v0.2.0", "a"]);
    assert.throws(() => versionFor([0, 1], released, "b", changed("src/room/RoomCore.ts")));
});

test("a commit released already is not released again", () => {
    const released = tags(["v0.1.3", "c"]);
    assert.equal(versionFor([0, 1], released, "c", changed("src/room/RoomCore.ts")), null);
});

test("with no release yet the series starts at .0", () => {
    assert.equal(versionFor([0, 1], tags(), "a", changed()), "0.1.0");
});

test("tags that are no release don't count", () => {
    const released = tags(["v0.1.2", "a"], ["v0.1.7-beta.1", "b"], ["latest", "b"], ["npm-v0.1.9", "b"]);
    assert.equal(versionFor([0, 1], released, "c", changed("src/room/RoomCore.ts")), "0.1.3");
});

test("version.txt holds two numbers on a line of their own, under its comments", () => {
    assert.deepEqual(seriesOf("# A comment\n\n0.3\n"), [0, 3]);
    assert.throws(() => seriesOf("0.3.1\n"));
    assert.throws(() => seriesOf("0.3\n0.4\n"));
    assert.throws(() => seriesOf("01.3\n"));
});

test("an annotated tag counts for the commit it points at", () => {
    const listing = "v0.1.0 1111111111111111111111111111111111111111 2222222222222222222222222222222222222222\nv0.1.1 3333333333333333333333333333333333333333 \n";
    assert.deepEqual([...tagsOf(listing)], [["v0.1.0", "2222222222222222222222222222222222222222"], ["v0.1.1", "3333333333333333333333333333333333333333"]]);
});
