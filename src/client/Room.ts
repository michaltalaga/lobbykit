import { Listeners } from "../listeners.ts";
import { type FromTheRoom, type GameMessage, isMessage, type Lane, ROOM_CLOSES, type RoomView, type ToTheRoom, type Unsubscribe } from "../wire.ts";
import type { Channel, Closed, ConnectionState, RoomDoor } from "./Channel.ts";

/** What a room's close codes mean to its player: every text replaceable, for a game in another language. */
export interface RoomTexts {
    readonly full: string;
    readonly gone: string;
    readonly update: string;
    readonly elsewhere: string;
    readonly tooMany: string;
    /** Where the room closed with no reason of its own. */
    readonly ended: string;
}

export const ROOM_TEXTS: RoomTexts = {
    full: "This game is full.",
    gone: "That game is no longer there.",
    update: "This game was set up on another build of the game: reload the page to update yours.",
    elsewhere: "You opened this game somewhere else.",
    tooMany: "Too many messages: the connection is made again.",
    ended: "The game has ended.",
};

/** Where a game's message to the players comes from: the room's rules ("room"), or the player at a seat, passed on by the room. */
export type From = number | "room";

/**
 * How a game's pages talk to each other once they are in a room, whoever keeps it. Over the server's WebSocket both lanes go reliably
 * (`unreliable` false), and every message is a message to the server — billed — so a real-time game sends less often there.
 */
export interface Transport {
    /** Whether the unreliable lane is truly unreliable here: false where it goes reliably, as on a WebSocket. */
    readonly unreliable: boolean;
    /**
     * Sends a game's message to the player at seat `to`, or to everybody else in the room ("others", the default: the other seats and
     * whoever watches), passed on by the room. False: the line is not open — a reliable message is said again by whoever said it once it
     * is; an unreliable one is lost, as it may be anyway.
     */
    send(message: GameMessage, options?: { readonly to?: number | "others"; readonly lane?: Lane }): boolean;
    /** `heard` is told each game's message that comes: from the room's rules, or from a player. */
    onMessage(heard: (message: GameMessage, from: From) => void): Unsubscribe;
}

/** What a game is handed once it plays in a room: the seats, who is host, and how to talk to the others. */
export interface GameSession {
    /** The seat played at this page, or null where it watches. */
    readonly you: number | null;
    /**
     * The seat whose browser keeps the room — a direct game's creator, 0 — or, on the server, the seat a host-authoritative game lets run
     * the game (0). A field, not a constant, so that the host may one day pass to another seat.
     */
    readonly host: number;
    readonly transport: Transport;
}

/**
 * A room as a page is in it, whoever keeps it — the server, or a direct game's creator's browser: the seats as the room says they are,
 * this seat's choice and Ready, and a session for the game once it plays. The room is reached through a channel (`RoomDoor`): the page
 * does not know which kind. A dropped channel is made again; the room then says where it stands again.
 *
 * What the room says of itself (`room`) and why it closed are read here; a game's own messages are passed on (`onMessage`), and its
 * own messages to the room's rules go out by `send`.
 */
export class Room<View extends RoomView = RoomView, Choice = unknown> {
    private viewOf: View | null = null;
    private problemOf: string | null = null;
    private buildToUpdateTo: string | null = null;
    private readonly connection: Channel<ToTheRoom | GameMessage>;
    private readonly texts: RoomTexts;
    private readonly listeners = new Listeners();
    private readonly roomListeners = new Listeners<[View]>();
    private readonly messageListeners = new Listeners<[GameMessage, From]>();
    private changes = 0;

    /** `door` opens the channel to the room `id`: a WebSocket to the server, or a line to the browser that keeps a direct game. */
    constructor(door: RoomDoor<unknown, ToTheRoom | GameMessage>, readonly id: string, options: { readonly texts?: Partial<RoomTexts> } = {}) {
        this.texts = { ...ROOM_TEXTS, ...options.texts };
        this.connection = door(message => this.heard(message), () => this.changed());
        this.connection.subscribe(() => this.connectionChanged());
        const connection = this.connection;
        const room = this;
        this.session = {
            get you() { return room.ownSeat; },
            host: 0,
            transport: {
                get unreliable() { return connection.unreliable; },
                send: (message, { to = "others", lane = "reliable" } = {}) => connection.send({ t: "relay", to, m: message }, lane),
                onMessage: listener => this.messageListeners.add(listener),
            },
        };
    }

    /** The room as it last said it stands, or null before it has. */
    get view(): View | null { return this.viewOf; }

    /** The seat this page plays, or null: it watches, or has not been seated yet. */
    get ownSeat(): number | null {
        const you = this.viewOf?.you;
        return you !== undefined && "seat" in you ? you.seat : null;
    }

    /** Whether the one at this page is an admin watching: they may see what the players hide. */
    get seesBothHands(): boolean {
        const you = this.viewOf?.you;
        return you !== undefined && "watching" in you && you.admin;
    }

    get connectionState(): ConnectionState { return this.connection.state; }

    /** How the room's line was closed for good, or null while it is not. */
    get closed(): Closed | null { return this.connection.closed; }

    /** Why this page is not in the room — full, gone, another version, the game ended — or null while it is. */
    get problem(): string | null { return this.problemOf; }

    /** Whether the room would not have this page at a seat: the game is full — its seats taken by others. */
    get isFull(): boolean { return this.connection.closed?.code === ROOM_CLOSES.full; }

    /** The version the room was set up on, where this page runs another: the player should update their game. */
    get updateTo(): string | null { return this.buildToUpdateTo; }

    /** Changes each time anything here does. */
    get version(): number { return this.changes; }

    /** How the game talks to the others in the room: the room's session. */
    readonly session: GameSession;

    enter(): void {
        this.connection.open();
    }

    choose(choice: Choice): void {
        this.connection.send({ t: "choose", choice });
    }

    /** Gets Ready, carrying what the game's rules ask of a Ready seat (Underworlds: the hash of its half of the seed). */
    ready(carrying: Readonly<Record<string, unknown>> = {}): void {
        this.connection.send({ t: "ready", ...carrying });
    }

    unready(): void {
        this.connection.send({ t: "unready" });
    }

    /** Says a game's own message to the room's rules (Underworlds: its answers, how the match ended). */
    send(message: GameMessage, lane?: Lane): boolean {
        return this.connection.send(message, lane);
    }

    /** Leaves the game for good: a game under way is abandoned, one not started left to its creator — or closed, if it is theirs. */
    leave(): void {
        this.connection.send({ t: "leave" });
        this.stop();
    }

    /** Lets the room go without leaving the game: a player may come back to it, somebody watching stops watching. */
    stop(): void {
        this.connection.close();
        this.changed();
    }

    /** `listener` is told each time anything here changes. */
    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    /** `listener` is told each time the room says where it stands — before those following anything here are told it changed. */
    onRoom(listener: (view: View) => void): Unsubscribe {
        return this.roomListeners.add(listener);
    }

    /** `listener` is told each game's message that comes, from the room's rules or from a player. */
    onMessage(listener: (message: GameMessage, from: From) => void): Unsubscribe {
        return this.messageListeners.add(listener);
    }

    private heard(message: unknown): void {
        if (!isMessage(message)) return;
        const said = message as FromTheRoom | GameMessage;
        switch (said.t) {
            case "room": {
                this.viewOf = (said as Extract<FromTheRoom, { t: "room" }>).room as View;
                this.roomListeners.tell(this.viewOf);
                return this.changed();
            }
            case "update": {
                this.buildToUpdateTo = (said as Extract<FromTheRoom, { t: "update" }>).build;
                return this.changed();
            }
            case "from": {
                const { seat, m } = said as Extract<FromTheRoom, { t: "from" }>;
                if (typeof seat === "number" && isMessage(m)) this.messageListeners.tell(m as GameMessage, seat);
                return;
            }
            default: return this.messageListeners.tell(said as GameMessage, "room");
        }
    }

    private connectionChanged(): void {
        const closed = this.connection.closed;
        if (closed !== null && closed.code !== 1000 && this.problemOf === null) this.problemOf = this.whyClosed(closed);
        this.changed();
    }

    private whyClosed({ code, reason }: Closed): string {
        switch (code) {
            case ROOM_CLOSES.full: return this.texts.full;
            case ROOM_CLOSES.gone: return this.texts.gone;
            case ROOM_CLOSES.update: return this.texts.update;
            case ROOM_CLOSES.elsewhere: return this.texts.elsewhere;
            case ROOM_CLOSES.tooMany: return this.texts.tooMany;
            default: return reason === "" ? this.texts.ended : reason;
        }
    }

    private changed(): void {
        this.changes++;
        this.listeners.tell();
    }
}
