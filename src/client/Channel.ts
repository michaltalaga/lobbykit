import type { Lane, Unsubscribe } from "../wire.ts";

/** Where a channel stands: connecting — or connecting again, after it dropped —, open, or closed for good. */
export type ConnectionState = "connecting" | "open" | "closed";

/** How a channel was closed for good: by the other end, with its code and why, or from this end (1000). */
export interface Closed {
    readonly code: number;
    readonly reason: string;
}

/**
 * A line to a game's room, as a table speaks over it: what it says goes out as values (`Out`), what it hears comes in as values to
 * whoever opened it (`RoomDoor`). Three kinds carry it — a WebSocket to the server (`Connection`), a line straight to the browser of the
 * player who keeps a direct game's room (`GuestLine`), or that player's own page (`TableLine`) — and the room's table (`Room`) does not
 * know which: each keeps itself up and says whether it is open.
 */
export interface Channel<Out = unknown> {
    readonly state: ConnectionState;
    /** Why it was closed for good, or null while it is open or being opened. */
    readonly closed: Closed | null;
    /** Whether what is said on the unreliable lane goes unreliably — false where it goes reliably, as everything does on a WebSocket. */
    readonly unreliable: boolean;
    /** Opens it. */
    open(): void;
    /** Says `message` — or nothing, while the channel is not open: whoever says it says again what is missing once it is. */
    send(message: Out, lane?: Lane): boolean;
    /** Closes it for good, from this end. */
    close(): void;
    /** `listener` is called each time it opens, drops or is closed for good. */
    subscribe(listener: () => void): Unsubscribe;
}

/**
 * Opens a channel to a room: what it hears goes to `heard`, and `opened` is told each time it opens — the first time and each time
 * again — so that the table can say what the room is missing.
 */
export type RoomDoor<In = unknown, Out = unknown> = (heard: (message: In) => void, opened: () => void) => Channel<Out>;
