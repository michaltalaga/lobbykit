import type { Unsubscribe } from "../wire.ts";
import type { MeetingTrouble } from "./PeerNetwork.ts";

/** What went wrong reaching another browser of a direct game, as its player is told: `MeetingTrouble`, or nobody answered the code (`GuestLine`). */
export type DirectTrouble = MeetingTrouble | "notFound";

/** A direct game as a page shows it: its code, whether this browser hosts it, and what went wrong reaching the other, if anything. */
export interface DirectGame {
    readonly code: string;
    readonly hosting: boolean;
    readonly trouble: DirectTrouble | null;
    subscribe(listener: () => void): Unsubscribe;
}
