import { DurableObject } from "cloudflare:workers";
import { type Asking, RoomCore } from "../room/RoomCore.ts";
import type { KeptRoom, Line, Listing, RoomHost, RoomLog, RoomRules, RoomTimes, Run } from "../room/rules.ts";
import { type FromTheLobby, type GameInTheLobby, ROOM_CLOSES } from "../wire.ts";
import { HourlyCount, type Limits, TokenBucket } from "./limits.ts";

/** A game a server plays: its rooms' rules, and what it does beside them — all of it optional but the rules. */
export interface GameServer<Env> {
    readonly rules: RoomRules;
    /** A game ended or was abandoned while being played: the game keeps its record, if it keeps any. Called again where it changes (another table's report). */
    ended?(room: KeptRoom, log: RoomLog, env: Env): Promise<void>;
    /** A game being played, as the admin's view shows it — or null: it is not shown. */
    live?(room: KeptRoom, log: RoomLog, connected: readonly boolean[]): unknown;
    /** The games that ended, as the admin's view lists them (`search`: by player) — the game's records, if it keeps any. */
    endedList?(env: Env, search: string | undefined): Promise<readonly unknown[]>;
}

/** What the server's Durable Objects need of its setup. */
export interface ObjectsSetup<Env> {
    readonly games: Readonly<Record<string, GameServer<Env>>>;
    readonly defaultGame: string;
    readonly headerPrefix: string;
    readonly limits: Limits;
    readonly times: (env: Env) => RoomTimes;
    readonly lobbyOf: (env: Env, game: string) => LobbyStub;
}

/** The lobby, as the Worker and the rooms call it. */
export interface LobbyStub {
    fetch(request: Request): Promise<Response>;
    listed(listing: Listing): Promise<void>;
    unlisted(id: string): Promise<void>;
    everyListing(): Promise<Listing[]>;
    mayCreate(email: string, most: number): Promise<boolean>;
    mayMint(email: string, most: number): Promise<boolean>;
    nameOf(email: string): Promise<string | null>;
    setName(email: string, name: string): Promise<void>;
}

/** A room, as the Worker calls it. */
export interface RoomStub {
    fetch(request: Request): Promise<Response>;
    create(creator: { readonly email: string; readonly name: string }, build: string, game: string): Promise<void>;
    close(because: string): Promise<void>;
    live(): Promise<unknown>;
}

/** Who a connection to a room is, kept with it while the room hibernates. */
interface Attachment {
    readonly email: string;
    readonly seat: number | null;
    readonly admin: boolean;
}

/**
 * A game's lobby: the rooms that are open, being set up or being played, as they list themselves (`listed`, `unlisted`), pushed to
 * everyone in the lobby as soon as one changes. Its connections only listen — nothing is said to it, so it is billed for nothing but the
 * connections themselves — and hibernate between changes. It also counts what each caller does (rooms created, TURN credentials), and
 * keeps the names they play under where the game keeps them nowhere else.
 */
export class LobbyObject<Env = unknown> extends DurableObject<Env> {
    private listings = new Map<string, Listing>();
    private readonly created = new HourlyCount();
    private readonly minted = new HourlyCount();

    constructor(ctx: DurableObjectState, env: Env, private readonly headerPrefix: string) {
        super(ctx, env);
        void ctx.blockConcurrencyWhile(async () => {
            const kept = await ctx.storage.list<Listing>({ prefix: "game:" });
            this.listings = new Map([...kept.values()].map(listing => [listing.id, listing]));
        });
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }

    override async fetch(request: Request): Promise<Response> {
        if (request.headers.get("Upgrade") !== "websocket") return new Response("The lobby is entered by WebSocket", { status: 426 });
        const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ email: request.headers.get(`${this.headerPrefix}email`) ?? "" });
        this.tell(server);
        return new Response(null, { status: 101, webSocket: client });
    }

    /** A room tells the lobby of its game as it stands now. */
    async listed(listing: Listing): Promise<void> {
        this.listings.set(listing.id, listing);
        await this.ctx.storage.put(`game:${listing.id}`, listing);
        this.tellEveryone();
    }

    /** A room's game is over, abandoned or closed: it is no longer listed. */
    async unlisted(id: string): Promise<void> {
        if (!this.listings.delete(id)) return;
        await this.ctx.storage.delete(`game:${id}`);
        this.tellEveryone();
    }

    /** Every game listed, as the admin's view takes them: emails and all. */
    async everyListing(): Promise<Listing[]> {
        return [...this.listings.values()];
    }

    /** Whether `email` may create one more room: they created fewer than `most` in the last hour. */
    async mayCreate(email: string, most: number): Promise<boolean> {
        return this.created.take(email, most, Date.now());
    }

    /** Whether `email` may have TURN credentials once more: they asked fewer than `most` times in the last hour. */
    async mayMint(email: string, most: number): Promise<boolean> {
        return this.minted.take(email, most, Date.now());
    }

    async nameOf(email: string): Promise<string | null> {
        return (await this.ctx.storage.get<string>(`name:${email}`)) ?? null;
    }

    async setName(email: string, name: string): Promise<void> {
        await this.ctx.storage.put(`name:${email}`, name);
    }

    override async webSocketMessage(): Promise<void> {
        // Nothing is said to the lobby: it only tells.
    }

    override async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
        try { socket.close(code === 1005 ? 1000 : code, reason); } catch { /* closed already */ }
    }

    private tellEveryone(): void {
        for (const socket of this.ctx.getWebSockets()) this.tell(socket);
    }

    private tell(socket: WebSocket): void {
        const { email } = socket.deserializeAttachment() as { email: string };
        const message: FromTheLobby = { t: "games", games: gamesFor(email, [...this.listings.values()]) };
        try { socket.send(JSON.stringify(message)); } catch { /* closing */ }
    }
}

/** The games as `email` is shown them, the newest first: their own marked by their seat in it, nobody's email given away. */
export function gamesFor(email: string, listings: readonly Listing[]): GameInTheLobby[] {
    return [...listings].sort((one, other) => other.createdAt - one.createdAt).map(listing => {
        const { id, status, players, createdAt, startedAt, ...extra } = listing;
        const seat = email === "" ? -1 : players.findIndex(player => player?.email === email);
        return { id, status, players: players.map(player => player?.name ?? null), ...extra, createdAt, startedAt, yourSeat: seat < 0 ? null : seat };
    });
}

interface RunRow extends Record<string, SqlStorageValue> {
    readonly seat: number;
    readonly first: number;
    readonly answers: string;
    readonly at: number;
    readonly round: number;
}

/** A room's log in its Durable Object's SQL: a run to a row (`runs`: seat, first, answers, at, round). */
class SqlLog implements RoomLog {
    /** The number each seat's next entry has. Read off the runs, kept up as runs come. */
    private nextOf = new Map<number, number>();

    constructor(private readonly sql: SqlStorage) {
        sql.exec("CREATE TABLE IF NOT EXISTS runs (seat INTEGER NOT NULL, first INTEGER NOT NULL, answers TEXT NOT NULL, at INTEGER NOT NULL, round INTEGER NOT NULL, PRIMARY KEY (seat, first)) WITHOUT ROWID");
    }

    next(seat: number): number {
        const known = this.nextOf.get(seat);
        if (known !== undefined) return known;
        const last = this.sql.exec<RunRow>("SELECT seat, first, answers, at, round FROM runs WHERE seat = ? ORDER BY first DESC LIMIT 1", seat).toArray()[0];
        const next = last === undefined ? 0 : last.first + (JSON.parse(last.answers) as unknown[]).length;
        this.nextOf.set(seat, next);
        return next;
    }

    append(seat: number, from: number, entries: readonly unknown[], round: number): void {
        this.sql.exec("INSERT INTO runs (seat, first, answers, at, round) VALUES (?, ?, ?, ?, ?)", seat, from, JSON.stringify(entries), Date.now(), round);
        this.nextOf.set(seat, from + entries.length);
    }

    bySeat(): unknown[][] {
        const bySeat: unknown[][] = [];
        for (const row of this.sql.exec<RunRow>("SELECT seat, first, answers, at, round FROM runs ORDER BY seat, first")) (bySeat[row.seat] ??= []).push(...JSON.parse(row.answers) as unknown[]);
        return bySeat;
    }

    runs(): Run[] {
        return this.sql.exec<RunRow>("SELECT seat, first, answers, at, round FROM runs ORDER BY at, seat, first").toArray().map(runOf);
    }

    last(): Run | null {
        const row = this.sql.exec<RunRow>("SELECT seat, first, answers, at, round FROM runs ORDER BY at DESC LIMIT 1").toArray()[0];
        return row === undefined ? null : runOf(row);
    }

    forget(): void {
        this.nextOf = new Map();
    }
}

function runOf(row: RunRow): Run {
    return { seat: row.seat, from: row.first, entries: JSON.parse(row.answers) as unknown[], at: row.at, round: row.round };
}

/** A connection to the room, as the room knows it: who it is, kept on its WebSocket. */
interface SocketLine extends Line {
    readonly socket: WebSocket;
}

/**
 * One room of a game (`RoomCore`, with the game's rules), kept by a Durable Object: its connections are WebSockets that hibernate
 * between messages (`acceptWebSocket`) — a room costs nothing while its players think, and a message wakes it —, it keeps itself in its
 * storage — one value, "room", and its log a run to a row of its SQL (`runs`) — so that it wakes where it was, and it cleans up after
 * itself with its alarm.
 */
export class RoomObject<Env = unknown> extends DurableObject<Env> {
    private core: RoomCore;
    private game: string;
    private readonly log: SqlLog;
    private readonly host: RoomHost;
    private readonly lineOf = new WeakMap<WebSocket, SocketLine>();
    private readonly buckets = new WeakMap<WebSocket, TokenBucket>();

    constructor(ctx: DurableObjectState, env: Env, private readonly setup: ObjectsSetup<Env>) {
        super(ctx, env);
        this.log = new SqlLog(ctx.storage.sql);
        this.host = this.hostOf(ctx, env);
        this.game = setup.defaultGame;
        this.core = this.coreFor(null);
        void ctx.blockConcurrencyWhile(async () => {
            const kept = (await ctx.storage.get<KeptRoom>("room")) ?? null;
            this.core = this.coreFor(kept);
        });
        // Keeping a connection alive costs nothing: the room is not woken for it.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }

    /** Sets the room up for its creator, who takes the first seat: the version of the game they play is the room's. */
    async create(creator: { readonly email: string; readonly name: string }, build: string, game: string): Promise<void> {
        const room = RoomCore.newRoom(this.serverOf(game).rules, this.ctx.id.toString(), build, creator, Date.now());
        if (game !== this.setup.defaultGame) {
            this.game = game;
            this.core = this.coreFor(null);
        }
        await this.core.create(game === this.setup.defaultGame ? room : { ...room, game });
    }

    /** Closes the room from outside — an admin. A game being played is abandoned (and recorded, where the game keeps records); one not started is gone. */
    async close(because: string): Promise<void> {
        await this.core.close(because);
    }

    /** The game as the admin's view shows it while it is played, or null. */
    async live(): Promise<unknown> {
        const room = this.core.room;
        const live = this.serverOf(this.game).live;
        if (room === null || room.status !== "playing" || live === undefined) return null;
        return live(room, this.log, room.seats.map((_, seat) => this.core.isConnected(seat))) ?? null;
    }

    /**
     * A connection to the room: a player at their seat — the creator, back again, or somebody joining (`join`) —, or somebody watching
     * (`watch`). Who they are the Worker has said (its headers); the version their game runs is in `build`.
     */
    override async fetch(request: Request): Promise<Response> {
        if (request.headers.get("Upgrade") !== "websocket") return new Response("A room is entered by WebSocket", { status: 426 });
        const url = new URL(request.url);
        const prefix = this.setup.headerPrefix;
        const email = request.headers.get(`${prefix}email`) ?? "";
        const name = decodeURIComponent(request.headers.get(`${prefix}name`) ?? "");
        const admin = request.headers.get(`${prefix}admin`) === "1";
        const asking: Asking = { build: url.searchParams.get("build") ?? "", join: url.searchParams.has("join"), watch: url.searchParams.has("watch") };
        const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
        const admission = await this.core.admit({ email, name, admin }, asking);
        if ("refused" in admission) {
            this.accept(server, { email, seat: null, admin });
            if (admission.refused.first !== undefined) server.send(JSON.stringify(admission.refused.first));
            server.close(admission.refused.code, admission.refused.reason);
            return new Response(null, { status: 101, webSocket: client });
        }
        const line = this.accept(server, { email, seat: admission.seat, admin });
        await this.core.entered(line);
        return new Response(null, { status: 101, webSocket: client });
    }

    override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
        if (typeof data !== "string") return;
        let bucket = this.buckets.get(socket);
        if (bucket === undefined) {
            bucket = new TokenBucket(this.setup.limits.messagesInABurst, this.setup.limits.messagesPerSecond, Date.now());
            this.buckets.set(socket, bucket);
        }
        if (!bucket.take(Date.now())) {
            try { socket.close(ROOM_CLOSES.tooMany, "Too many messages"); } catch { /* closed already */ }
            return;
        }
        let message: unknown;
        try {
            message = JSON.parse(data);
        } catch {
            return;
        }
        await this.core.heard(this.line(socket), message, "reliable");
    }

    override async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
        try { socket.close(code === 1005 ? 1000 : code, reason); } catch { /* closed already */ }
        await this.core.left(this.line(socket));
    }

    override async webSocketError(socket: WebSocket): Promise<void> {
        await this.core.left(this.line(socket));
    }

    override async alarm(): Promise<void> {
        await this.core.alarm();
    }

    /** What the room needs of the Durable Object it runs in: kept apart from the object's own methods, which its callers may call. */
    private hostOf(ctx: DurableObjectState, env: Env): RoomHost {
        return {
            log: this.log,
            save: async room => { await ctx.storage.put("room", room); },
            clear: async () => {
                await ctx.storage.deleteAlarm();
                await ctx.storage.deleteAll();
                this.log.forget();
            },
            lines: () => ctx.getWebSockets().filter(socket => socket.readyState === WebSocket.OPEN).map(socket => this.line(socket)),
            send: (line, message) => { try { (line as SocketLine).socket.send(JSON.stringify(message)); } catch { /* closing */ } },
            close: (line, code, reason) => { try { (line as SocketLine).socket.close(code, reason); } catch { /* closed already */ } },
            now: () => Date.now(),
            wakeAt: async at => { await ctx.storage.setAlarm(at); },
            list: async listing => { await this.setup.lobbyOf(env, this.game).listed(listing); },
            unlist: async id => { await this.setup.lobbyOf(env, this.game).unlisted(id); },
        };
    }

    private coreFor(kept: KeptRoom | null): RoomCore {
        if (kept !== null) this.game = typeof kept.game === "string" && kept.game in this.setup.games ? kept.game : this.setup.defaultGame;
        const server = this.serverOf(this.game);
        const ended = server.ended;
        return new RoomCore(this.host, server.rules, kept, {
            times: this.setup.times(this.env),
            ...(ended === undefined ? {} : { ended: (room: KeptRoom, log: RoomLog) => ended(room, log, this.env) }),
        });
    }

    private serverOf(game: string): GameServer<Env> {
        const server = this.setup.games[game] ?? this.setup.games[this.setup.defaultGame];
        if (server === undefined) throw new Error(`No game ${game} is played here`);
        return server;
    }

    private accept(socket: WebSocket, attachment: Attachment): SocketLine {
        this.ctx.acceptWebSocket(socket, [attachment.seat === null ? "watchers" : `seat:${attachment.seat}`]);
        socket.serializeAttachment(attachment);
        return this.line(socket);
    }

    private line(socket: WebSocket): SocketLine {
        let line = this.lineOf.get(socket);
        if (line === undefined) {
            const { email, seat, admin } = socket.deserializeAttachment() as Attachment;
            line = { socket, email, seat, admin };
            this.lineOf.set(socket, line);
        }
        return line;
    }
}
