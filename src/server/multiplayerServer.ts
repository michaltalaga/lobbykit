import type { RoomTimes } from "../room/rules.ts";
import type { Me } from "../wire.ts";
import { type Identify, identityFromVars, type IdentityConfig, isAdmin, keptName, NoIdentity } from "./identity.ts";
import { LIMITS, type Limits } from "./limits.ts";
import { type GameServer, gamesFor, LobbyObject, type LobbyStub, type ObjectsSetup, RoomObject, type RoomStub } from "./objects.ts";
import { mintTurnCredentials, type TurnKey, turnKeyFromVars } from "./turn.ts";

/** Who sent a request, as the Worker found them: their identity, the name they play under, and whether they are an admin. */
export interface Caller {
    readonly email: string;
    readonly name: string | null;
    readonly admin: boolean;
}

/** Where the names players play under are kept. Left out, in the lobby's own storage. */
export interface NameStore<Env> {
    get(env: Env, email: string): Promise<string | null>;
    set(env: Env, email: string, name: string): Promise<void>;
}

/** What a Durable Object namespace is to the server: the binding of the game's Worker. */
export interface Namespace {
    idFromName(name: string): DurableObjectId;
    idFromString(id: string): DurableObjectId;
    newUniqueId(): DurableObjectId;
    get(id: DurableObjectId): unknown;
}

export interface MultiplayerServerOptions<Env> {
    /** The games the server plays, by their ids: each its rooms' rules, and a lobby of its own. */
    readonly games: Readonly<Record<string, GameServer<Env>>>;
    /** The game a page plays where it names none (`ServerClientOptions.game`): its rooms and its lobby keep the names they had before games were named. Left out, the first. */
    readonly defaultGame?: string;
    /** The bindings of the server's two Durable Objects in the game's Worker (the classes it exports: `Lobby`, `Room`). */
    readonly lobbies: (env: Env) => Namespace;
    readonly rooms: (env: Env) => Namespace;
    /** Where the server's routes are: "/api". */
    readonly api?: string;
    /** Who a request comes from. Left out, as the Worker's vars say (IDENTITY "name" or "access": `emailOf`). */
    readonly identify?: Identify<Env>;
    /** Whether `email` may open the admin's view. Left out, those of ADMIN_EMAILS. */
    readonly isAdmin?: (email: string, env: Env) => boolean;
    readonly names?: NameStore<Env>;
    /** The name a player picked, as it is kept — or null: refused. Left out, trimmed and at most 24 characters (`keptName`). */
    readonly keptName?: (name: unknown) => string | null;
    /** What the headers start with that say who the caller is, from the Worker to its objects: "x-lk-". */
    readonly headerPrefix?: string;
    /** The name of the default game's lobby: "lobby". Another game's is "<this>:<its id>". */
    readonly lobbyName?: string;
    /** How long a room waits to be started, and to be played on. Left out, half an hour and a day. */
    readonly times?: (env: Env) => RoomTimes;
    readonly limits?: Partial<Limits>;
    /** TURN for direct games: the key that mints credentials (left out: TURN_KEY_ID and TURN_KEY_API_TOKEN of the Worker's secrets; none, no TURN), and how long they last. */
    readonly turn?: { readonly key?: (env: Env) => TurnKey | null; readonly ttl?: number };
    /** The game's own routes beside the server's — its records —, under the same `api`, after the server's: a Response, or null where it has none. `path` is split at "/"; the admin's (`admin/…`) are reached by admins alone. */
    readonly routes?: (request: Request, env: Env, caller: Caller, path: readonly string[]) => Promise<Response | null> | Response | null;
}

/** A game's Worker's server: its way in, and the two Durable Object classes the Worker exports. */
export interface MultiplayerServer<Env> {
    /** Answers a request under the server's routes — or null: it is none of the server's (the game's files, say). */
    fetch(request: Request, env: Env): Promise<Response | null>;
    readonly Lobby: new (ctx: DurableObjectState, env: Env) => LobbyObject<Env>;
    readonly Room: new (ctx: DurableObjectState, env: Env) => RoomObject<Env>;
}

const DEFAULT_TIMES: RoomTimes = { openFor: 30 * 60_000, abandonAfter: 24 * 3_600_000 };
/** How long TURN credentials last, in seconds: a long match with a strict network still relayed at its end. */
const TURN_TTL = 4 * 60 * 60;

/**
 * Online play's server, as one Cloudflare Worker serves it beside the game: the API under `api`, one lobby Durable Object for each game,
 * one room Durable Object for each room. It finds who each request is from (`identify`) and hands it on: to the lobby, to a room, to the
 * admin's view — the admins' only —, to the game's own routes.
 *
 *  GET  /api/me                        who you are, and the name you play under       PUT /api/me {name}  picks it
 *  POST /api/games {build, game?}      creates a room, you in its first seat — its id
 *  GET  /api/lobby?game=               (WebSocket) the rooms listed, as they change
 *  GET  /api/rooms/:id?build=…         (WebSocket) a room: your seat; &join=1 to take a free seat; &watch=1 to watch
 *  GET  /api/turn                      short-lived TURN credentials for a direct game, where the Worker has a TURN key
 *  GET  /api/admin/games?game=&search= the rooms being played, the open ones, and those that ended (the game's records)
 *  POST /api/admin/games/:id/close     closes a room; a game being played is abandoned
 *
 * The game's Worker exports the classes (`export class Lobby extends server.Lobby {}`, the same for `Room`) and answers with `fetch`.
 */
export function multiplayerServer<Env>(options: MultiplayerServerOptions<Env>): MultiplayerServer<Env> {
    const gameIds = Object.keys(options.games);
    const defaultGame = options.defaultGame ?? gameIds[0];
    if (defaultGame === undefined || !(defaultGame in options.games)) throw new Error("A server plays at least one game, and its default is one of them");
    const api = `${options.api ?? "/api"}/`;
    const prefix = options.headerPrefix ?? "x-lk-";
    const lobbyName = options.lobbyName ?? "lobby";
    const limits: Limits = { ...LIMITS, ...options.limits };
    const identify = options.identify ?? (identityFromVars as unknown as Identify<Env>);
    const adminOf = options.isAdmin ?? ((email: string, env: Env) => isAdmin(email, (env as { ADMIN_EMAILS?: string }).ADMIN_EMAILS));
    const nameKept = options.keptName ?? keptName;
    const turnKey = options.turn?.key ?? ((env: Env) => turnKeyFromVars(env as { TURN_KEY_ID?: string; TURN_KEY_API_TOKEN?: string }));
    const turnTtl = options.turn?.ttl ?? TURN_TTL;

    const lobbyOf = (env: Env, game: string): LobbyStub => {
        const lobbies = options.lobbies(env);
        return lobbies.get(lobbies.idFromName(game === defaultGame ? lobbyName : `${lobbyName}:${game}`)) as LobbyStub;
    };
    const roomOf = (env: Env, id: string | undefined): RoomStub | null => {
        if (id === undefined || !/^[0-9a-f]{64}$/.test(id)) return null;
        try {
            const rooms = options.rooms(env);
            return rooms.get(rooms.idFromString(id)) as RoomStub;
        } catch {
            return null;
        }
    };
    const names: NameStore<Env> = options.names ?? {
        get: (env, email) => lobbyOf(env, defaultGame).nameOf(email),
        set: (env, email, name) => lobbyOf(env, defaultGame).setName(email, name),
    };
    const setup: ObjectsSetup<Env> = { games: options.games, defaultGame, headerPrefix: prefix, limits, times: options.times ?? (() => DEFAULT_TIMES), lobbyOf };
    const gameOf = (asked: unknown): string | null => asked === undefined || asked === null ? defaultGame : typeof asked === "string" && asked in options.games ? asked : null;

    /** The request as an object of the server is handed it: with who sent it, which only the Worker can say. */
    const withCaller = (request: Request, caller: Caller): Request => {
        const headers = new Headers(request.headers);
        headers.set(`${prefix}email`, caller.email);
        headers.set(`${prefix}name`, encodeURIComponent(caller.name ?? ""));
        headers.set(`${prefix}admin`, caller.admin ? "1" : "0");
        return new Request(request, { headers });
    };

    async function fetch(request: Request, env: Env): Promise<Response | null> {
        const url = new URL(request.url);
        if (!url.pathname.startsWith(api)) return null;
        let caller: Caller;
        try {
            const email = await identify(request, env);
            caller = { email, name: await names.get(env, email), admin: adminOf(email, env) };
        } catch (error) {
            if (error instanceof NoIdentity) return json({ error: error.message }, 401);
            throw error;
        }
        const path = url.pathname.slice(api.length).split("/");
        const [area, id, action, ...rest] = path;
        const method = request.method;
        if (area === "me" && id === undefined && method === "GET") return json(meOf(caller));
        if (area === "me" && id === undefined && method === "PUT") return setName(request, env, caller);
        if (area === "games" && id === undefined && method === "POST") return createRoom(request, env, caller);
        if (area === "lobby" && id === undefined && method === "GET") {
            const game = gameOf(url.searchParams.get("game") ?? undefined);
            return game === null ? json({ error: "No such game is played here" }, 404) : lobbyOf(env, game).fetch(withCaller(request, caller));
        }
        if (area === "rooms" && id !== undefined && action === undefined && method === "GET") {
            const room = roomOf(env, id);
            return room === null ? json({ error: "There is no such game" }, 404) : room.fetch(withCaller(request, caller));
        }
        if (area === "turn" && id === undefined && method === "GET") return turn(env, caller);
        if (area === "admin") {
            if (!caller.admin) return json({ error: "Only an admin may open this" }, 403);
            // /api/admin/<what>/<id>/<action>
            const [what, which, doing] = [id, action, rest[0]];
            if (what === "games" && which === undefined && method === "GET") return adminView(env, url);
            if (what === "games" && doing === "close" && method === "POST") return closeRoom(env, which);
        }
        return (await options.routes?.(request, env, caller, path)) ?? json({ error: "Not found" }, 404);
    }

    async function setName(request: Request, env: Env, caller: Caller): Promise<Response> {
        const body = await request.json<{ name?: unknown }>().catch(() => ({ name: undefined }));
        const name = nameKept(body.name);
        if (name === null) return json({ error: "A name is needed" }, 400);
        await names.set(env, caller.email, name);
        return json(meOf({ ...caller, name }));
    }

    async function createRoom(request: Request, env: Env, caller: Caller): Promise<Response> {
        if (caller.name === null) return json({ error: "Pick a name first" }, 409);
        const body = await request.json<{ build?: unknown; game?: unknown }>().catch(() => ({ build: undefined, game: undefined }));
        const build = typeof body.build === "string" ? body.build : "";
        const game = gameOf(body.game);
        if (game === null) return json({ error: "No such game is played here" }, 404);
        if (!await lobbyOf(env, game).mayCreate(caller.email, limits.roomsPerHour)) return json({ error: "Too many games created: wait a while" }, 429);
        const rooms = options.rooms(env);
        const id = rooms.newUniqueId();
        await (rooms.get(id) as RoomStub).create({ email: caller.email, name: caller.name }, build, game);
        return json({ id: id.toString() });
    }

    async function turn(env: Env, caller: Caller): Promise<Response> {
        const key = turnKey(env);
        if (key === null) return json({ error: "No TURN server is offered here" }, 404);
        if (!await lobbyOf(env, defaultGame).mayMint(caller.email, limits.turnPerHour)) return json({ error: "Too many asked for: wait a while" }, 429);
        try {
            return json({ iceServers: await mintTurnCredentials(key, turnTtl) });
        } catch (error) {
            return json({ error: error instanceof Error ? error.message : "No TURN credentials" }, 502);
        }
    }

    async function adminView(env: Env, url: URL): Promise<Response> {
        const game = gameOf(url.searchParams.get("game") ?? undefined);
        if (game === null) return json({ error: "No such game is played here" }, 404);
        const search = url.searchParams.get("search") ?? undefined;
        // What comes back over RPC is typed loosely: it is what the objects returned, as they typed it.
        const listings = await lobbyOf(env, game).everyListing();
        const playing = listings.filter(listing => listing.status === "playing");
        const live = (await Promise.all(playing.map(async listing => await roomOf(env, listing.id)?.live() ?? null))).filter(each => each !== null);
        const ended = await options.games[game]?.endedList?.(env, search) ?? [];
        return json({ live, open: gamesFor("", listings.filter(listing => listing.status !== "playing")), ended });
    }

    async function closeRoom(env: Env, id: string | undefined): Promise<Response> {
        const room = roomOf(env, id);
        if (room === null) return json({ error: "There is no such game" }, 404);
        await room.close("Closed by the admin");
        return json({ closed: id });
    }

    return {
        fetch,
        Lobby: class extends LobbyObject<Env> {
            constructor(ctx: DurableObjectState, env: Env) {
                super(ctx, env, prefix);
            }
        },
        Room: class extends RoomObject<Env> {
            constructor(ctx: DurableObjectState, env: Env) {
                super(ctx, env, setup);
            }
        },
    };
}

function meOf(caller: Caller): Me {
    return { email: caller.email, name: caller.name, admin: caller.admin };
}

/** A JSON answer, never cached. */
export function json(body: unknown, status = 200): Response {
    return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export type { IdentityConfig };
