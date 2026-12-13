import type { Channel, Closed, ConnectionState } from "../client/Channel.ts";
import { Listeners } from "../listeners.ts";
import type { Lane, Unsubscribe } from "../wire.ts";
import type { Line } from "../room/rules.ts";

/** The browser that keeps a direct game's room, as its creator's own page's line reaches it. */
export interface TableHost {
    tableOpened(line: TableLine): void;
    tableSaid(line: TableLine, message: unknown, lane: Lane): void;
    tableClosed(line: TableLine): void;
    /** Whether the unreliable lane to every guest goes unreliably. */
    readonly unreliableToGuests: boolean;
}

/**
 * The creator's own page's line to the room its browser keeps: within the page, but heard as a message from the server is — after what
 * is under way has run (a microtask) —, so that the page cannot tell it from a WebSocket. It is the room's line at the host's seat (0).
 */
export class TableLine implements Channel, Line {
    readonly seat = 0;
    readonly admin = false;
    private current: ConnectionState = "connecting";
    private closedFor: Closed | null = null;
    private readonly listeners = new Listeners();

    constructor(private readonly host: TableHost, readonly email: string, private readonly heard: (message: unknown) => void, private readonly opened: () => void) {}

    get state(): ConnectionState { return this.current; }

    get closed(): Closed | null { return this.closedFor; }

    get unreliable(): boolean { return this.host.unreliableToGuests; }

    open(): void {
        if (this.current !== "connecting" || this.closedFor !== null) return;
        this.become("open");
        this.opened();
        this.host.tableOpened(this);
    }

    send(message: unknown, lane: Lane = "reliable"): boolean {
        if (this.current !== "open") return false;
        this.host.tableSaid(this, message, lane);
        return true;
    }

    close(): void {
        if (this.closedFor !== null) return;
        this.closedFor = { code: 1000, reason: "Closed" };
        this.become("closed");
        this.host.tableClosed(this);
    }

    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    /** The room says `message` to this page. */
    deliver(message: unknown): void {
        queueMicrotask(() => { if (this.current === "open") this.heard(message); });
    }

    private become(state: ConnectionState): void {
        this.current = state;
        this.listeners.tell();
    }
}
