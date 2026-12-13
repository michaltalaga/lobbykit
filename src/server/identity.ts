/**
 * Who a request comes from. Behind Cloudflare Access, the email Access signed into the request's token (`Cf-Access-Jwt-Assertion`,
 * or the `CF_Authorization` cookie): the token is checked against the team's keys and the application's audience, so that nobody
 * gets in by writing a header — where IDENTITY is "access". Until a proper login IDENTITY is "name": nobody signs in, and the page says
 * who it is, the name its player typed, by the `X-Dev-User` header or the `devUser` parameter (a WebSocket can send no header) — anybody
 * may say any name.
 */

export interface IdentityConfig {
    /** "name": who you are is the name the page says, until a proper login. "access": the email Cloudflare Access signed in. */
    readonly IDENTITY?: string;
    readonly ACCESS_TEAM_DOMAIN?: string;
    readonly ACCESS_AUD?: string;
}

/** Why a request has no identity: none was given, or what was given does not hold. */
export class NoIdentity extends Error {
    constructor(message: string) {
        super(message);
        this.name = "NoIdentity";
    }
}

/** Who sent a request: their identity — an email, in lower case — or `NoIdentity` thrown where there is none to be trusted. A server's identity is pluggable. */
export type Identify<Env> = (request: Request, env: Env) => Promise<string>;

/** The email of whoever sent `request`, in lower case, as `config` says to find it. Throws `NoIdentity` when there is none to be trusted. */
export async function emailOf(request: Request, config: IdentityConfig, keys: AccessKeys = accessKeys): Promise<string> {
    if (config.IDENTITY === "name") return typedNameOf(request);
    const team = config.ACCESS_TEAM_DOMAIN ?? "";
    const audience = config.ACCESS_AUD ?? "";
    if (team === "" || audience === "") throw new NoIdentity("Cloudflare Access is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD");
    const token = request.headers.get("Cf-Access-Jwt-Assertion") ?? cookieOf(request, "CF_Authorization");
    if (token === null) throw new NoIdentity("No Cloudflare Access token");
    const claims = await verifiedClaims(token, await keys(team), team, audience);
    const email = typeof claims.email === "string" ? claims.email : null;
    if (email === null) throw new NoIdentity("The Access token names no email");
    return email.toLowerCase();
}

/** The identity the Worker's vars say: IDENTITY "name" or "access" (`emailOf`). */
export const identityFromVars: Identify<IdentityConfig> = (request, env) => emailOf(request, env);

/** The longest a name the page says it is may be. */
const LONGEST_TYPED_NAME = 64;

/**
 * Where nobody signs in, who you are is the name you play under, as you typed it — the same name is the same player, from any browser —
 * in lower case, its spaces single. Until a proper login, there is no more to it.
 */
export function typedNameOf(request: Request): string {
    const given = request.headers.get("X-Dev-User") ?? new URL(request.url).searchParams.get("devUser") ?? "";
    const who = given.replace(/\s+/g, " ").trim().toLowerCase();
    if (who === "" || who.length > LONGEST_TYPED_NAME) throw new NoIdentity("Say who you are: the name you play under");
    return who;
}

function cookieOf(request: Request, name: string): string | null {
    const cookies = request.headers.get("Cookie") ?? "";
    for (const part of cookies.split(";")) {
        const [key, ...value] = part.trim().split("=");
        if (key === name) return value.join("=");
    }
    return null;
}

/** The public keys a team's Access signs its tokens with, by key id. */
export type AccessKeys = (team: string) => Promise<ReadonlyMap<string, CryptoKey>>;

interface Jwk extends JsonWebKey {
    readonly kid?: string;
}

const keysOfTeams = new Map<string, { readonly keys: ReadonlyMap<string, CryptoKey>; readonly until: number }>();

/** The team's keys, from its certs address, kept for an hour. */
const accessKeys: AccessKeys = async team => {
    const kept = keysOfTeams.get(team);
    if (kept !== undefined && kept.until > Date.now()) return kept.keys;
    const response = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!response.ok) throw new NoIdentity(`Could not fetch the Access keys of ${team}`);
    const { keys } = await response.json<{ keys: Jwk[] }>();
    const imported = new Map<string, CryptoKey>();
    for (const jwk of keys) {
        if (jwk.kid === undefined) continue;
        imported.set(jwk.kid, await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
    keysOfTeams.set(team, { keys: imported, until: Date.now() + 60 * 60 * 1000 });
    return imported;
};

/** The claims of an RS256 token signed by one of `keys`, for `audience`, issued by the team and not expired. */
async function verifiedClaims(token: string, keys: ReadonlyMap<string, CryptoKey>, team: string, audience: string): Promise<Record<string, unknown>> {
    const parts = token.split(".");
    if (parts.length !== 3) throw new NoIdentity("The Access token is malformed");
    const [header, payload, signature] = parts as [string, string, string];
    const head = JSON.parse(textOf(header)) as { alg?: string; kid?: string };
    if (head.alg !== "RS256" || head.kid === undefined) throw new NoIdentity("The Access token is not signed as Access signs");
    const key = keys.get(head.kid);
    if (key === undefined) throw new NoIdentity("The Access token is signed by a key the team does not have");
    const signed = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytesOf(signature), new TextEncoder().encode(`${header}.${payload}`));
    if (!signed) throw new NoIdentity("The Access token's signature does not hold");
    const claims = JSON.parse(textOf(payload)) as Record<string, unknown>;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) throw new NoIdentity("The Access token is for another application");
    if (claims.iss !== `https://${team}`) throw new NoIdentity("The Access token was issued by another team");
    if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) throw new NoIdentity("The Access token has expired");
    return claims;
}

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
    const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
    return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

function textOf(base64url: string): string {
    return new TextDecoder().decode(bytesOf(base64url));
}

/** Whether `email` is on the admin list (emails separated by commas: ADMIN_EMAILS). */
export function isAdmin(email: string, adminEmails: string | undefined): boolean {
    return (adminEmails ?? "").split(",").map(each => each.trim().toLowerCase()).filter(each => each !== "").includes(email);
}

/** The longest a name a player plays under may be, in characters. */
export const LONGEST_NAME = 24;

/** `name` as it is kept: trimmed, its spaces single, at most `LONGEST_NAME` long — or null when nothing is left of it. */
export function keptName(name: unknown): string | null {
    if (typeof name !== "string") return null;
    const kept = name.replace(/\s+/g, " ").trim().slice(0, LONGEST_NAME).trim();
    return kept === "" ? null : kept;
}
