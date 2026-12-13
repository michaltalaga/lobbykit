import { Listeners } from "../listeners.ts";
import type { Timer } from "../timer.ts";
import type { Unsubscribe } from "../wire.ts";
import type { Channel, Closed, ConnectionState } from "./Channel.ts";

/** What a connection needs of a WebSocket: the browser's, or one a test stands in with. */
export interface SocketLike {
    readonly readyState: number;
    onopen: ((event: unknown) => void) | null;
    onmessage: ((event: { readonly data: unknown }) => void) | null;
    onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    send(data: string): void;
    close(code?: number, reason?: string): void;
}

/** Opens a WebSocket to `url`: on a page, the browser's `new WebSocket(url)`. */
export type SocketMaker = (url: string) => SocketLike;

/** The browser's WebSockets, as a connection takes them. */
export const browserSockets: SocketMaker = url => {
    const socket = new WebSocket(url);
    const like: SocketLike = {
        get readyState() { return socket.readyState; },
        onopen: null, onmessage: null, onclose: null, onerror: null,
        send: data => socket.send(data),
        close: (code, reason) => socket.close(code, reason),
    };
    socket.onopen = event => like.onopen?.(event);
    socket.onmessage = event => like.onmessage?.({ data: event.data });
    socket.onclose = event => like.onclose?.({ code: event.code, reason: event.reason });
    socket.onerror = event => like.onerror?.(event);
    return like;
};

export interface ConnectionOptions {
    /** What the waits are timed with: before connecting again, and between the pings that keep it alive. */
    readonly timer: Timer;
    /** The close codes the server closes with when it will not have the connection back: it is not made again. */
    readonly finalCodes?: readonly number[];
    /** Told each time the connection opens — the first time, and each time again. */
    readonly onOpen?: () => void;
}

/** WebSocket's OPEN. */
const OPEN = 1;
/** How long it waits before connecting again, the first time, the second, and from then on. */
const AGAIN_AFTER = [1_000, 2_000, 5_000, 10_000];
/** How often an idle connection says it is there: the server answers without waking (its auto-response), so it costs nothing. */
const KEEP_ALIVE = 45_000;

/**
 * A WebSocket to the server that keeps itself up: it says each message from the server as a value (JSON), sends one as JSON, pings
 * while idle, and connects again when the connection drops — a lost signal, a laptop asleep, the server redeployed — unless the server
 * closed it for good (`finalCodes`) or this end did (`close`). Whoever reads it sees whether it is open (`state`, `subscribe`). Both
 * lanes go reliably over it.
 */
export class Connection<In = unknown, Out = unknown> implements Channel<Out> {
    private socket: SocketLike | null = null;
    private current: ConnectionState = "connecting";
    private closedFor: Closed | null = null;
    private tries = 0;
    private readonly listeners = new Listeners();

    constructor(private readonly url: string, private readonly makeSocket: SocketMaker, private readonly onMessage: (message: In) => void, private readonly options: ConnectionOptions) {}

    get state(): ConnectionState { return this.current; }

    /** Why it was closed for good, or null while it is open or being opened. */
    get closed(): Closed | null { return this.closedFor; }

    get unreliable(): boolean { return false; }

    /** Opens it. */
    open(): void {
        if (this.socket !== null || this.closedFor !== null) return;
        const socket = this.makeSocket(this.url);
        this.socket = socket;
        socket.onopen = () => {
            this.tries = 0;
            this.become("open");
            void this.keepAlive(socket);
            this.options.onOpen?.();
        };
        socket.onmessage = event => {
            if (typeof event.data !== "string" || event.data === "pong") return;
            let message: In;
            try {
                message = JSON.parse(event.data) as In;
            } catch {
                return;
            }
            this.onMessage(message);
        };
        socket.onclose = event => this.dropped(socket, event);
        socket.onerror = () => {};
    }

    /** Sends `message` — or nothing, while the connection is not open: whoever sends says again what is missing once it is (`onOpen`). */
    send(message: Out): boolean {
        if (this.socket?.readyState !== OPEN) return false;
        this.socket.send(JSON.stringify(message));
        return true;
    }

    /** Closes it for good, from this end. */
    close(): void {
        if (this.closedFor !== null) return;
        this.closedFor = { code: 1000, reason: "Closed" };
        const socket = this.socket;
        this.socket = null;
        socket?.close(1000, "Closed");
        this.become("closed");
    }

    /** `listener` is called each time it opens, drops or is closed for good. */
    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    private dropped(socket: SocketLike, { code, reason }: { readonly code: number; readonly reason: string }): void {
        if (this.socket !== socket) return;
        this.socket = null;
        if (this.options.finalCodes?.includes(code) === true) {
            this.closedFor = { code, reason };
            this.become("closed");
            return;
        }
        this.become("connecting");
        const wait = AGAIN_AFTER[Math.min(this.tries++, AGAIN_AFTER.length - 1)];
        void this.options.timer(wait).then(() => this.open());
    }

    private async keepAlive(socket: SocketLike): Promise<void> {
        while (this.socket === socket) {
            await this.options.timer(KEEP_ALIVE);
            if (this.socket === socket && socket.readyState === OPEN) socket.send("ping");
        }
    }

    private become(state: ConnectionState): void {
        this.current = state;
        this.listeners.tell();
    }
}
