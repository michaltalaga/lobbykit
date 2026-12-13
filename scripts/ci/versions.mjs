// What a release publishes, and as which version (.github/workflows/release.yml). lobbykit is released when something it ships changed since
// its last release: its sources, its build, its manifest and lock file, its README and licence, and version.txt. Its tests, CI and the
// type-checking alone are not shipped, and release nothing. Its version is the two numbers of version.txt and the next patch after its last
// release that has them; its releases are the tags the release makes, v1.2.3.
//
//     node scripts/ci/versions.mjs <commit>
//
// from the repository's root, with the history and the tags fetched, says what to release of that commit, and gives the workflow `version`:
// the version to release, or empty for none.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

export const VERSION_FILE = "version.txt";
export const TAG_PREFIX = "v";

const SHIPPED_FILES = new Set([
    "package.json",
    "package-lock.json",
    "tsconfig.base.json",
    "tsconfig.build.json",
    "tsconfig.server.build.json",
    "README.md",
    "LICENSE",
    VERSION_FILE,
]);

/** Whether a changed file is shipped: the sources, the build's scripts (not CI's), and the files above. */
export const ships = path => /^src\//.test(path) || /^scripts\/(?!ci\/)/.test(path) || SHIPPED_FILES.has(path);

const number = "(0|[1-9]\\d*)";

/** The series version.txt names, such as 0.1: its one line that is neither empty nor a comment. */
export function seriesOf(text) {
    const lines = text.split("\n").map(line => line.trim()).filter(line => line !== "" && !line.startsWith("#"));
    const match = lines.length === 1 ? new RegExp(`^${number}\\.${number}$`).exec(lines[0]) : null;
    if (match === null) throw new Error(`${VERSION_FILE} must hold two numbers, such as 0.1, on a line of their own.`);
    return [Number(match[1]), Number(match[2])];
}

/** Each tag and the commit it points at, from `git for-each-ref`'s lines of a name, an object and, for an annotated tag, its commit. */
export function tagsOf(listing) {
    const tags = new Map();
    for (const line of listing.split("\n")) {
        const [name, object, commit] = line.trim().split(" ");
        if (name && object) tags.set(name, commit || object);
    }
    return tags;
}

/** The version a tag releases, as [major, minor, patch], or null for a tag that is no release. */
function releaseOf(tag) {
    const match = new RegExp(`^${TAG_PREFIX}${number}\\.${number}\\.${number}$`).exec(tag);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] ?? 0) - (b[2] ?? 0);

/**
 * The version to release `commit` as, or null where there is nothing to: it is out already, or nothing shipped changed since the last
 * release. `changedSince(commit)` gives the paths that changed between that commit and the one to release.
 */
export function versionFor(series, tags, commit, changedSince) {
    const releases = [...tags].map(([tag, at]) => ({ version: releaseOf(tag), at })).filter(release => release.version !== null);
    if (releases.some(release => release.at === commit)) return null;
    const last = releases.reduce((newest, release) => (newest === null || compare(release.version, newest.version) > 0 ? release : newest), null);
    if (last !== null) {
        if (compare(series, last.version.slice(0, 2)) < 0) throw new Error(`${VERSION_FILE} says ${series.join(".")}, but ${last.version.join(".")} is out already.`);
        if (!changedSince(last.at).some(ships)) return null;
    }
    const patches = releases.filter(release => release.version[0] === series[0] && release.version[1] === series[1]).map(release => release.version[2]);
    return [...series, patches.length === 0 ? 0 : Math.max(...patches) + 1].join(".");
}

if (import.meta.main) {
    const commit = process.argv[2] ?? "";
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("Give the commit to release, whole: node scripts/ci/versions.mjs <commit>.");
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    const tags = tagsOf(git("for-each-ref", "refs/tags", "--format=%(refname:strip=2) %(objectname) %(*objectname)"));
    const changedSince = at => git("diff", "--name-only", "--no-renames", "--no-relative", "-z", at, commit).split("\0").filter(path => path !== "");
    const version = versionFor(seriesOf(readFileSync(VERSION_FILE, "utf8")), tags, commit, changedSince);
    const said = `lobbykit: ${version ?? "nothing new"}`;
    console.log(said);
    const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `### What is released of ${commit}\n\n${said}\n`);
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `version=${version ?? ""}\n`);
}
