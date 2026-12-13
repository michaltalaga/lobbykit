/**
 * What goes between a game's pages and the room they play in, whoever keeps the room — the server (`lobbykit/server`), or the browser of
 * the player who created a direct game (`lobbykit/direct`) — and between a page and the lobby. The package's own words only: a game adds
 * messages and fields of its own (its `RoomRules`), which the package passes on and never reads.
 *
 * Messages to a room are as small as they can be: on Cloudflare each message to a Durable Object is billed (twenty to a request), one
 * from it is free.
 */

/** Stops following what was subscribed to. */
export type Unsubscribe = () => void;

/**
 * How a message travels: reliably and in order (everything the package says, and what a game must not lose), or unreliably and in no
 * order — sent once, dropped where it is lost, overtaken by what is sent after it (a real-time game's snapshots and inputs: only the
 * latest matters). Where a line cannot carry the unreliable lane as such (a WebSocket), it carries it reliably.
 */
export type Lane = "reliable" | "unreliable";

/** A message of a game's own: anything that says what it is, by a `t` the package does not use itself. */
export interface GameMessage {
    readonly t: string;
    readonly [field: string]: unknown;
}

/** The close codes a room gives a connection it does not take, or no longer keeps. */
export const ROOM_CLOSES = {
    /** The game is full, or has started: there is no seat for a newcomer — they may watch, where the room lets anybody. */
    full: 4409,
    /** There is no such game, or it is over and gone. */
    gone: 4404,
    /** The tables run different versions of the game (`build`): the one closed should update theirs. */
    update: 4426,
    /** The same player opened the game somewhere else: the newer connection keeps the seat. */
    elsewhere: 4000,
    /** The game is over, abandoned or closed: nothing more will happen in it. */
    ended: 4001,
    /** The connection said too much too fast: it is closed, and may come back. */
    tooMany: 4429,
} as const;

/** Who the server takes the one at a page to be. */
export interface Me {
    /** Who they are: the email a login gave, or the name they typed, in lower case (`typedNameIdentity`). */
    readonly email: string;
    /** The name they play under, once they have picked one. */
    readonly name: string | null;
    /** Whether they may open the admin's view. */
    readonly admin: boolean;
}

/** Who is looking at a room: one of its players, at their seat, or somebody watching — an admin, who may see what the players hide, or not. */
export type InTheRoom = { readonly seat: number } | { readonly watching: true; readonly admin: boolean };

/** A seat of a room as everybody there sees it. A game's rules may add fields of their own (`RoomRules.seatView`). */
export interface SeatInTheRoom<Choice = unknown> {
    readonly name: string;
    /** What the seat brings to the table — a warband and deck, a class: the game's own, which the package never reads — or null. */
    readonly choice: Choice | null;
    readonly ready: boolean;
    /** Whether the player is connected to the room now. */
    readonly connected: boolean;
}

/**
 * Where a room stands: open — waiting for players to join; setting up — every seat taken, choosing and getting Ready; playing; over —
 * the game ended; abandoned — left, idle too long, or closed. A game may add steps of its own between Ready and playing
 * (`RoomRules.phases`: Underworlds' "revealing", the halves of its seed coming in).
 */
export type RoomStatus = "open" | "settingUp" | "playing" | "over" | "abandoned";

/** A room as it is sent to whoever is in it. A game's rules add fields of their own, beside these (`RoomRules.view`). */
export interface RoomView<Choice = unknown> {
    readonly id: string;
    readonly status: RoomStatus | (string & {});
    /** The version of the game the room was set up on (a build label, a protocol version): every table in it plays that one. */
    readonly build: string;
    readonly seats: readonly (SeatInTheRoom<Choice> | null)[];
    readonly you: InTheRoom;
    /** Why the room was abandoned — "Anna left the match", "No move for 24 hours" — or null. */
    readonly endedBecause: string | null;
}

/** A game the lobby lists. A game's rules may add fields of their own (`RoomRules.listing`). */
export interface GameInTheLobby {
    readonly id: string;
    readonly status: "open" | "settingUp" | "playing";
    /** The players' names, seat by seat: null for a seat nobody has taken. */
    readonly players: readonly (string | null)[];
    readonly createdAt: number;
    readonly startedAt: number | null;
    /** The seat the one looking has in it — their own game — or null. */
    readonly yourSeat: number | null;
}

/** What the lobby sends: every game it lists, each time one changes. */
export type FromTheLobby = { readonly t: "games"; readonly games: readonly GameInTheLobby[] };

/** What a table says to its room, of the package's own words: a game's own messages go beside them. */
export type ToTheRoom =
    | { readonly t: "choose"; readonly choice: unknown }
    | { readonly t: "ready"; readonly [carried: string]: unknown }
    | { readonly t: "unready" }
    | { readonly t: "leave" }
    /** A game's message for another seat (`to`), or for everybody else in the room ("others"), passed on as it is. */
    | { readonly t: "relay"; readonly to: number | "others"; readonly m: GameMessage };

/** What a room says to a table, of the package's own words: a game's own messages go beside them. */
export type FromTheRoom =
    | { readonly t: "room"; readonly room: RoomView }
    | { readonly t: "update"; readonly build: string }
    /** A game's message from the player at `seat`, passed on by the room. */
    | { readonly t: "from"; readonly seat: number; readonly m: GameMessage };

/** Whether `message`, heard from another browser or a socket, is a message at all: an object that says what it is. */
export function isMessage(message: unknown): message is { readonly t: string } {
    return typeof message === "object" && message !== null && typeof (message as { t?: unknown }).t === "string";
}
