import { Listeners } from "../listeners.ts";
import { isMessage, type Unsubscribe } from "../wire.ts";
import { codeTyped } from "./code.ts";
import type { Meeting, MeetingTrouble, PeerNetwork } from "./PeerNetwork.ts";
import { neighbourhoodOf, publicAddresses } from "./publicAddresses.ts";

/** A direct game as its creator's browser tells it to the browsers nearby: its code and its creator's name. A game may add fields of its own. */
export interface NearbyGame {
    readonly code: string;
    readonly host: string;
    readonly [field: string]: unknown;
}

/** What a browser says to those nearby: the game it hosts, to be joined — or, null, none any more. */
interface Told {
    readonly t: "nearby";
    readonly game: NearbyGame | null;
}

/**
 * What goes wrong: this browser could not tell where it is (`noAddress`: the STUN servers could not be reached, or the browser keeps its
 * address to itself), or the meeting place could not be reached or started (`MeetingTrouble`).
 */
export type NearbyTrouble = "noAddress" | Exclude<MeetingTrouble, "cannotConnect">;

/** The longest name a game is told under: a player's longest. */
const LONGEST_NAME = 24;
/** How many games are listed at most: a crowded address — a mobile network's, a campus' — lists no more. */
const MOST_GAMES = 20;

/** A neighbourhood this browser has gone to: its meeting, and the browsers met there. */
interface Neighbourhood {
    meeting: Meeting | null;
    readonly peers: Set<string>;
}

/**
 * The direct games on this browser's network, with no code to type: the browsers seen from the same public address (`publicAddresses`,
 * `neighbourhoodOf`) meet at a meeting named after it, on the same `PeerNetwork` as direct games, and a game's creator tells the others
 * there its game (`announce`); each lists the games it is told (`games`), until their creators withdraw them or go.
 *
 * It is not the local network itself, which a page cannot see: every browser behind the same address is "nearby" — on a mobile network
 * or a campus, strangers too. A game told here is told with its code, so anybody behind the address can join it: announcing is its
 * creator's choice.
 */
export class Nearby {
    private neighbourhoods: Neighbourhood[] = [];
    /** What each browser met has told, by its neighbourhood and itself. */
    private readonly heard = new Map<string, NearbyGame>();
    private told: NearbyGame | null = null;
    private troubleOf: NearbyTrouble | null = null;
    private running = false;
    /** Counts each start: addresses found for a start since stopped are not gone to. */
    private run = 0;
    private readonly listeners = new Listeners();

    /** `addresses`: where this browser is seen from — the STUN servers' answers (`publicAddresses`), unless given (a test's own). */
    constructor(private readonly network: PeerNetwork, private readonly addresses: () => Promise<readonly string[]> = () => publicAddresses()) {}

    /** The games the browsers nearby tell, each once, in the order they were first told — at most twenty. */
    get games(): readonly NearbyGame[] {
        const games = new Map<string, NearbyGame>();
        for (const game of this.heard.values()) if (!games.has(game.code)) games.set(game.code, game);
        return [...games.values()].slice(0, MOST_GAMES);
    }

    get trouble(): NearbyTrouble | null { return this.troubleOf; }

    /** Finds out where this browser is, and goes to the browsers there: it lists the games they tell, and tells them this browser's. */
    start(): void {
        if (this.running) return;
        this.running = true;
        const run = ++this.run;
        void this.addresses().catch(() => []).then(addresses => {
            if (run !== this.run) return;
            const places = [...new Set(addresses.map(neighbourhoodOf).filter(place => place !== null))];
            if (places.length === 0) this.troubleOf = "noAddress";
            places.forEach((place, index) => this.goTo(place, index));
            this.listeners.tell();
        });
    }

    /** Tells the browsers nearby, now and as they come, this browser's game — or, null, that it has none any more (it started, it is full). */
    announce(game: NearbyGame | null): void {
        if (JSON.stringify(game) === JSON.stringify(this.told)) return;
        this.told = game;
        for (const { meeting, peers } of this.neighbourhoods) for (const peer of peers) meeting?.say(peer, this.telling());
    }

    /** Leaves the browsers nearby: they no longer list this browser's game, nor this browser theirs. It can start again. */
    stop(): void {
        if (!this.running) return;
        this.running = false;
        this.run++;
        for (const { meeting } of this.neighbourhoods) meeting?.leave();
        this.neighbourhoods = [];
        this.heard.clear();
        this.troubleOf = null;
        this.listeners.tell();
    }

    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    private goTo(place: string, index: number): void {
        const neighbourhood: Neighbourhood = { meeting: null, peers: new Set() };
        const key = (peer: string) => `${index} ${peer}`;
        this.neighbourhoods.push(neighbourhood);
        neighbourhood.meeting = this.network(place, {
            met: peer => {
                neighbourhood.peers.add(peer);
                if (this.told !== null) neighbourhood.meeting?.say(peer, this.telling());
            },
            parted: peer => {
                neighbourhood.peers.delete(peer);
                if (this.heard.delete(key(peer))) this.listeners.tell();
            },
            heard: (peer, message) => {
                if (!isMessage(message) || message.t !== "nearby") return;
                const game = nearbyGame((message as Partial<Told>).game);
                if (game === null) this.heard.delete(key(peer));
                else this.heard.set(key(peer), game);
                this.listeners.tell();
            },
            trouble: trouble => {
                // A browser nearby that cannot be reached tells nothing: the others still do.
                if (trouble === "cannotConnect") return;
                this.troubleOf = trouble;
                this.listeners.tell();
            },
            reachable: () => {
                if (this.troubleOf !== "noMeetingPlace") return;
                this.troubleOf = null;
                this.listeners.tell();
            },
        });
    }

    private telling(): Told {
        return { t: "nearby", game: this.told };
    }
}

/** A game as another browser told it, read: its code as a code, its creator's name cut to length — or null where it is none. */
function nearbyGame(told: unknown): NearbyGame | null {
    if (typeof told !== "object" || told === null) return null;
    const { code, host } = told as { code?: unknown; host?: unknown };
    const read = typeof code === "string" ? codeTyped(code) : null;
    if (read === null || typeof host !== "string") return null;
    return { ...told, code: read, host: host.trim().slice(0, LONGEST_NAME) };
}
