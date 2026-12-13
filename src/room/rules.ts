import type { GameMessage, Lane } from "../wire.ts";

/**
 * A seat of a room as the room keeps it: whose it is — `email`, the identity the server knows them by, or the key a direct game's guest
 * holds — the name they play under, and how far they have got with setting up. A game's rules keep fields of their own beside these
 * (Underworlds: the commitment to a half of the seed, and the half).
 */
export interface KeptSeat {
    readonly email: string;
    readonly name: string;
    /** What the seat brings to the table, as the rules keep it (`RoomRules.choice`), or null. */
    readonly choice: unknown;
    readonly ready: boolean;
    readonly [field: string]: unknown;
}

/** What a room keeps of itself, in one value. A game's rules keep fields of their own beside these (Underworlds: the outcome and the tables' digests). */
export interface KeptRoom {
    readonly id: string;
    /** The version of the game the room was set up on: every table in it runs that one. */
    readonly build: string;
    readonly status: string;
    readonly createdAt: number;
    readonly startedAt: number | null;
    readonly endedAt: number | null;
    /** Seat by seat; the first is the creator's, never null. */
    readonly seats: readonly (KeptSeat | null)[];
    readonly endedBecause: string | null;
    /** When the creator's connection dropped while the room was open: it is closed if they are not back soon. */
    readonly creatorGoneAt: number | null;
    readonly [field: string]: unknown;
}

/** A run of a seat's entries in the room's log, as it came: numbered from `from`, when, and the game's own count it was said at (Underworlds: its battle round). */
export interface Run {
    readonly seat: number;
    readonly from: number;
    readonly entries: readonly unknown[];
    readonly at: number;
    readonly round: number;
}

/**
 * Each seat's entries, kept by the room in order and numbered from 0, to be handed back to whoever comes back: a lockstep game's answers.
 * Kept where the room is: in the Durable Object's SQL, in a direct game's kept room, in memory.
 */
export interface RoomLog {
    /** How many entries `seat` has: the number its next one gets. */
    next(seat: number): number;
    /** Adds a run of `seat`'s entries, the first numbered `from` (its `next`), said at `round`. */
    append(seat: number, from: number, entries: readonly unknown[], round: number): void | Promise<void>;
    /** Every entry, seat by seat, in order. */
    bySeat(): unknown[][];
    /** Every run, in the order they came. */
    runs(): Run[];
    /** The latest run, or null. */
    last(): Run | null;
}

/** A connection to the room, as the room knows it: a player at their seat, or somebody watching (seat null). */
export interface Line {
    readonly seat: number | null;
    readonly email: string;
    readonly admin: boolean;
}

/** A room as it lists itself in the lobby: with its players' emails, which the lobby uses to tell each their own and never sends. */
export interface Listing {
    readonly id: string;
    readonly status: "open" | "settingUp" | "playing";
    readonly players: readonly ({ readonly email: string; readonly name: string } | null)[];
    readonly createdAt: number;
    readonly startedAt: number | null;
    readonly [field: string]: unknown;
}

/**
 * What a room needs of the place it runs in: somewhere to keep itself, its log, its connections, and a clock. Implemented by the
 * server's Durable Object (`lobbykit/server`), by a direct game's creator's browser (`BrowserHost`), and in memory (`MemoryRoom`).
 */
export interface RoomHost {
    /** Keeps the room as it stands. */
    save(room: KeptRoom): void | Promise<void>;
    /** Lets the room go for good: there is nothing more to keep of it. */
    clear(): void | Promise<void>;
    readonly log: RoomLog;
    /** The connections open now. */
    lines(): readonly Line[];
    send(line: Line, message: unknown, lane: Lane): void;
    /** Closes `line` from the room's end, with a code (`ROOM_CLOSES`) and why. A host may keep its own page's line open: it is the page itself. */
    close(line: Line, code: number, reason: string): void;
    now(): number;
    /** Wakes the room at `at` (its `alarm`): a host with no alarm (a browser) lets it be. */
    wakeAt(at: number): void | Promise<void>;
    /** Lists the room in the lobby as it stands, where there is a lobby (the server). */
    list?(listing: Listing): Promise<void>;
    unlist?(id: string): Promise<void>;
}

/** How long the room's clean-up waits, in milliseconds. */
export interface RoomTimes {
    /** How long a game may wait to be started — players to join, all to get Ready — before it is closed. */
    readonly openFor: number;
    /** How long a game being played may go without an entry in its log before it is abandoned. */
    readonly abandonAfter: number;
}

/**
 * What a game adds to its rooms. Every hook is optional: a room with none seats its players, takes any choice, starts once all are
 * Ready, and passes the game's messages between the seats (`relay`).
 */
export interface RoomRules {
    /** How many seats a room has (Underworlds: 2). */
    readonly seats: number;
    /**
     * Steps of the game's own between all being Ready and playing (Underworlds: "revealing", the halves of its seed coming in): the room
     * goes into the first once all are Ready, tells the rules (`allReady`), and is still being set up — a choice changed takes it back.
     */
    readonly phases?: readonly string[];
    /** The fields a seat of the rules' own has while it is not Ready, and goes back to when it is not (Underworlds: no commitment, no half). */
    readonly notReady?: Readonly<Record<string, unknown>>;
    /** The fields of the rules' own a new room starts with (Underworlds: no outcome, no digests). */
    readonly room?: Readonly<Record<string, unknown>>;
    /** Whether the players' messages to each other (`Transport`) are passed on: yes, unless false. */
    readonly relay?: boolean;
    /** The choice as the room keeps it, from what a seat said — or null: refused. Left out, any value but null is kept as it is. */
    choice?(said: unknown): unknown;
    /** What getting Ready carries, kept on the seat — or null: refused (Underworlds: the hash of its half of the seed). Left out, nothing. */
    ready?(said: GameMessage, seat: KeptSeat): Readonly<Record<string, unknown>> | null;
    /** All are Ready, the room in the first of `phases`, and every seat told. */
    allReady?(room: RoomControl): void | Promise<void>;
    /** A seat said a message of the game's own (Underworlds: its half of the seed, its answers, how the match ended). Others are let be. */
    heard?(room: RoomControl, seat: number, said: GameMessage, line: Line): void | Promise<void>;
    /** The fields of the rules' own a seat shows everybody (Underworlds: its commitment). */
    seatView?(seat: KeptSeat): Readonly<Record<string, unknown>>;
    /** The fields of the rules' own the room shows everybody in it (Underworlds: the halves, the answers, the outcome). */
    view?(room: KeptRoom, log: RoomLog): Readonly<Record<string, unknown>>;
    /** The fields of the rules' own the lobby lists the room with (Underworlds: the warbands). */
    listing?(room: KeptRoom): Readonly<Record<string, unknown>>;
}

/** The room, as a game's rules work it. */
export interface RoomControl {
    /** The room as it stands now — read it again after anything awaited. */
    readonly room: KeptRoom;
    readonly log: RoomLog;
    now(): number;
    /** The room as it stands, with `seat` changed. */
    withSeat(seat: number, change: Readonly<Record<string, unknown>>): KeptRoom;
    /** Keeps `room` as it now stands, and tells nobody. */
    save(room: KeptRoom): Promise<KeptRoom>;
    /** `seat` is no longer Ready (Underworlds: its half was not the one it committed to). */
    unready(seat: number): Promise<void>;
    /** The game starts, from `room`: playing. */
    start(room: KeptRoom): Promise<void>;
    /** The game ended, as `room` says: over. */
    finish(room: KeptRoom): Promise<void>;
    /** The room is abandoned, because of what `because` says: everybody is told and let go. */
    end(because: string): Promise<void>;
    /** Tells a seat, whoever watches, or one connection. */
    tell(to: number | "watchers" | Line, message: GameMessage): void;
    /** Tells everybody in the room where it stands. */
    tellEveryone(): void;
}
