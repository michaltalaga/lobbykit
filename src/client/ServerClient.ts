import type { LocalIdentity } from "../identity.ts";
import type { Timer } from "../timer.ts";
import { type FromTheLobby, type GameInTheLobby, type Me, ROOM_CLOSES } from "../wire.ts";
import { Connection, type SocketMaker } from "./Connection.ts";

/** How a table enters a room: at its own seat, taking a free seat, or watching. */
export type Entering = "seat" | "join" | "watch";

export interface ServerClientOptions {
    /** The page's own address: the server is under `api` on it (the same Worker serves the game and its server). */
    readonly origin: string;
    /** Where the server's routes are on the page's address: "/api". */
    readonly api?: string;
    /**
     * Which of the server's games this page plays, where it serves several (`multiplayerServer`'s `games`): each has rooms and a lobby
     * of its own. Left out, the server's default game — and nothing is said of it on the wire.
     */
    readonly game?: string;
    readonly fetch: typeof fetch;
    readonly sockets: SocketMaker;
    readonly timer: Timer;
    /**
     * Who this page says it is, where nobody signs in (the server's `typedNameIdentity`): the name its player typed. Behind a login the
     * server goes by the login instead, and the name is only the one they play under. Null: the page says nothing.
     */
    readonly identity: LocalIdentity | null;
}

/** The server said no, or could not be reached. */
export class OnlineProblem extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
        this.name = "OnlineProblem";
    }
}

/** What the admin's view lists: the games being played and those open, as the game's server shows them, and those that ended (the game's records, if it keeps any). */
export interface AdminView<Live = unknown, Ended = unknown, Open extends GameInTheLobby = GameInTheLobby> {
    readonly live: readonly Live[];
    readonly open: readonly Open[];
    readonly ended: readonly Ended[];
}

/** The close codes after which a room's connection is not made again: there is nothing to come back to, or the game must be updated. */
const ROOM_IS_DONE = [ROOM_CLOSES.full, ROOM_CLOSES.gone, ROOM_CLOSES.update, ROOM_CLOSES.elsewhere, ROOM_CLOSES.ended];

/** A game's server, as a page speaks to it (`lobbykit/server`): who you are, the lobby, the rooms, and the admin's view. */
export class ServerClient {
    constructor(protected readonly options: ServerClientOptions) {}

    /** Whether the page has to say who it is before the server can be asked anything: where nobody signs in, until its player has typed a name. */
    get asksWhoYouAre(): boolean {
        return this.options.identity !== null && this.options.identity.current === null;
    }

    /** Whether who the page is, is the name its player types: where nobody signs in. */
    get namesItself(): boolean {
        return this.options.identity !== null;
    }

    /** The name the player typed at this page, or null before they have: the name a direct game is played under, where the server cannot say. */
    get nameTyped(): string | null {
        return this.options.identity?.current ?? null;
    }

    /** Where nobody signs in, the player is who they say they are: the name they typed. Nothing, behind a login. */
    sayWhoYouAre(name: string): void {
        this.options.identity?.take(name);
    }

    me(): Promise<Me> {
        return this.call<Me>("GET", "/me");
    }

    pickName(name: string): Promise<Me> {
        return this.call<Me>("PUT", "/me", { name });
    }

    /** Creates a room with you in its first seat, set up on the game's version `build`: its id. */
    async createRoom(build: string): Promise<string> {
        return (await this.call<{ id: string }>("POST", "/games", this.options.game === undefined ? { build } : { build, game: this.options.game })).id;
    }

    /** The lobby: the games it lists, as they change. */
    lobby(onMessage: (message: FromTheLobby) => void): Connection<FromTheLobby, never> {
        return new Connection(this.socketUrl(`/lobby${this.gameQuery("?")}`), this.options.sockets, onMessage, { timer: this.options.timer });
    }

    /** A room, entered as `entering`, by a table running the game's version `build`. `onOpen` is told each time the connection opens. */
    room<In = unknown, Out = unknown>(id: string, entering: Entering, build: string, onMessage: (message: In) => void, onOpen: () => void): Connection<In, Out> {
        const query = `build=${encodeURIComponent(build)}${entering === "join" ? "&join=1" : entering === "watch" ? "&watch=1" : ""}${this.gameQuery("&")}`;
        return new Connection<In, Out>(this.socketUrl(`/rooms/${id}?${query}`), this.options.sockets, onMessage, { timer: this.options.timer, finalCodes: ROOM_IS_DONE, onOpen });
    }

    adminView<Live = unknown, Ended = unknown, Open extends GameInTheLobby = GameInTheLobby>(search?: string): Promise<AdminView<Live, Ended, Open>> {
        return this.call<AdminView<Live, Ended, Open>>("GET", `/admin/games${search === undefined || search === "" ? "" : `?search=${encodeURIComponent(search)}`}`);
    }

    async closeRoom(id: string): Promise<void> {
        await this.call("POST", `/admin/games/${id}/close`);
    }

    /**
     * Servers that relay a direct game's line where the two browsers cannot reach each other (TURN), with credentials for a few hours —
     * where the server hands them out (`multiplayerServer`'s `turn`). Null where it does not.
     */
    async iceServers(): Promise<RTCIceServer[] | null> {
        try {
            return (await this.call<{ iceServers: RTCIceServer[] }>("GET", "/turn")).iceServers;
        } catch {
            return null;
        }
    }

    /** Asks the server: `path` under its routes, with `body` as JSON. For a game's own routes beside the package's (its records). */
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
        let response: Response;
        try {
            response = await this.options.fetch(`${this.options.origin}${this.api}${path}`, {
                method,
                headers: { "Content-Type": "application/json", ...(this.devUser === null ? {} : { "X-Dev-User": this.devUser }) },
                body: body === undefined ? undefined : JSON.stringify(body),
                credentials: "same-origin",
            });
        } catch {
            throw new OnlineProblem(0, "The server cannot be reached.");
        }
        const answer = await response.json().catch(() => null) as (T & { error?: string }) | null;
        if (!response.ok || answer === null) throw new OnlineProblem(response.status, answer?.error ?? `The server answered ${response.status}.`);
        return answer;
    }

    /** The full address of `path` under the server's routes, saying who the page is where nobody signs in: for a link (a download). */
    address(path: string): string {
        return this.withDevUser(`${this.options.origin}${this.api}${path}`);
    }

    private get api(): string {
        return this.options.api ?? "/api";
    }

    private gameQuery(separator: string): string {
        return this.options.game === undefined ? "" : `${separator}game=${encodeURIComponent(this.options.game)}`;
    }

    private socketUrl(path: string): string {
        return this.withDevUser(`${this.options.origin.replace(/^http/, "ws")}${this.api}${path}`);
    }

    private get devUser(): string | null {
        return this.options.identity?.current ?? null;
    }

    private withDevUser(url: string): string {
        const devUser = this.devUser;
        if (devUser === null) return url;
        return `${url}${url.includes("?") ? "&" : "?"}devUser=${encodeURIComponent(devUser)}`;
    }
}
