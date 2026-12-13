import type { Lane } from "../wire.ts";

/**
 * Where browsers that know a direct game's code find each other and talk, with no server of the game's: a public meeting place that
 * needs no account (`trysteroNetwork`: public Nostr relays carry the introductions, encrypted with the code, and the browsers then talk
 * on WebRTC data channels of their own) — or, in the tests, one in memory (`MeetingPlace`). Whoever plays a direct game works through
 * this and nothing else: another implementation is another `PeerNetwork`, and nothing above it changes.
 */
export type PeerNetwork = (code: string, handlers: MeetingHandlers) => Meeting;

/**
 * What goes wrong there: a browser met there cannot be reached directly from this one (strict networks), no meeting place can be
 * reached at all (until it can: `reachable`), or this page could not start a meeting at all (what it needs did not load, or the browser
 * does not allow it).
 */
export type MeetingTrouble = "cannotConnect" | "noMeetingPlace" | "notStarted";

/** What a meeting place tells of the others who came with the same code. */
export interface MeetingHandlers {
    /** Another browser is there, on a line of its own to this one. */
    readonly met: (peer: string) => void;
    /** It has gone: its line dropped, or it left. */
    readonly parted: (peer: string) => void;
    /** It said `message`, on `lane`: a value, as it was said — whatever the other browser chose to say. */
    readonly heard: (peer: string, message: unknown, lane: Lane) => void;
    readonly trouble: (trouble: MeetingTrouble) => void;
    /** The meeting place, out of reach before (`noMeetingPlace`), can be reached again: the browsers with the code can meet there now. */
    readonly reachable: () => void;
}

/** This browser in a meeting place. */
export interface Meeting {
    /**
     * Says `message` to `peer` alone: reliably, in order with what was said before — or, on the unreliable lane, once, in no order, lost
     * where it is lost. Where the unreliable lane to `peer` is not open (yet, or at all: `unreliable`), it goes reliably.
     */
    say(peer: string, message: unknown, lane?: Lane): void;
    /** Whether what is said to `peer` on the unreliable lane goes unreliably now, or reliably for want of an unreliable line. */
    unreliable(peer: string): boolean;
    /** Leaves: what was said reliably is on its way first. */
    leave(): void;
}
