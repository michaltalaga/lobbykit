import type { FromTheRoom, GameMessage, ToTheRoom } from "../wire.ts";

/**
 * What a guest says first to a browser it meets with a direct game's code, as a page says it in its WebSocket's address to the server:
 * the name its player plays under, its key — drawn when it joined the game, kept with the game at its browser: the key is who the player
 * is in the game, as an email is on the server —, the version of the game it runs, and whether it takes a free seat (`join`) or its own.
 */
export interface Hello {
    readonly t: "hello";
    readonly name: string;
    readonly key: string;
    readonly build: string;
    readonly join: boolean;
}

/** What a guest's browser says to the host's: hello, then what any page says to its room. */
export type ToTheHost = Hello | ToTheRoom | GameMessage;

/** The host's browser closes a guest's line, as the server closes a WebSocket: with a code (`ROOM_CLOSES`) and why. */
export interface LineClosed {
    readonly t: "closed";
    readonly code: number;
    readonly reason: string;
}

/** What the host's browser says to a guest's: what any room says to its page, or that it will have no more of it. */
export type FromTheHost = FromTheRoom | GameMessage | LineClosed;
