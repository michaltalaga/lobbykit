import type { TextStore } from "../texts.ts";

/** A seat of a direct game as its host keeps it: whose it is — the key its player's browser holds (`Hello.key`) — and how far they have got. A game's rules keep fields of their own beside these. */
export interface HostedSeat {
    readonly key: string;
    readonly name: string;
    readonly choice: unknown;
    readonly ready: boolean;
    readonly [field: string]: unknown;
}

/**
 * A direct game's room as its host keeps it, in its creator's browser in place of the server: the seats, and each seat's entries in the
 * room's log so far (`answers`: a lockstep game's answers). A game's rules keep fields of their own beside these.
 */
export interface HostedRoom {
    readonly code: string;
    /** The version of the game the room was set up on: its creator's. */
    readonly build: string;
    readonly status: string;
    readonly seats: readonly (HostedSeat | null)[];
    readonly answers: readonly (readonly unknown[])[];
    readonly endedBecause: string | null;
    readonly [field: string]: unknown;
}

/** A direct game as a browser keeps it, for its player to come back to after a reload. */
export interface KeptDirectGame {
    readonly code: string;
    /** The name the player plays under in it: another tab of the browser where the same name is typed is the same player. */
    readonly as: string;
    /** Who the player is in the game: the key their browser says (`Hello.key`), or the creator's own. */
    readonly key: string;
    /** Another player's name, once somebody has joined. */
    readonly against: string | null;
    readonly status: string;
    /** When it last changed, in milliseconds: a game left alone long enough is forgotten. */
    readonly at: number;
    /** The game's room, kept by the browser of its creator — who hosts it —, or null at a guest's. */
    readonly room: HostedRoom | null;
}

/** How long a direct game nobody has touched is kept: a week. */
const FORGOTTEN_AFTER = 7 * 24 * 60 * 60 * 1000;

/**
 * The direct games a browser keeps, for their players to come back to: each under a key of its own — `prefix`, its code and the name it
 * is played under — so that two tabs of one browser, the creator's and a friend's, never write over each other. A game that ended is
 * forgotten; so is one left alone for a week.
 */
export class DirectGames {
    /** `prefix`: what the keys of the games start with, in the store — a game's own ("mygame.direct."). */
    constructor(private readonly store: TextStore, private readonly clock: () => number, private readonly prefix: string) {}

    /** The games `as` plays, being set up or under way, the latest first. */
    of(as: string): readonly KeptDirectGame[] {
        const games: KeptDirectGame[] = [];
        for (const key of this.store.keys()) {
            if (!key.startsWith(this.prefix)) continue;
            const game = this.read(key);
            if (game === null || this.clock() - game.at > FORGOTTEN_AFTER) this.store.remove(key);
            else if (game.as === as && game.status !== "over" && game.status !== "abandoned") games.push(game);
        }
        return games.sort((one, other) => other.at - one.at);
    }

    /** The game with that code `as` plays, or null. */
    find(code: string, as: string): KeptDirectGame | null {
        return this.read(this.keyOf(code, as));
    }

    /** Keeps `game` as it stands now. */
    keep(game: Omit<KeptDirectGame, "at">): void {
        this.store.set(this.keyOf(game.code, game.as), JSON.stringify({ ...game, at: this.clock() } satisfies KeptDirectGame));
    }

    forget(code: string, as: string): void {
        this.store.remove(this.keyOf(code, as));
    }

    private read(key: string): KeptDirectGame | null {
        const text = this.store.get(key);
        if (text === null) return null;
        try {
            const game = JSON.parse(text) as Partial<KeptDirectGame> | null;
            return typeof game?.code === "string" && typeof game.as === "string" && typeof game.key === "string" && typeof game.at === "number" ? game as KeptDirectGame : null;
        } catch {
            return null;
        }
    }

    private keyOf(code: string, as: string): string {
        return `${this.prefix}${code}.${as}`;
    }
}
