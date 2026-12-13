import type { SocketLike, SocketMaker } from "../client/Connection.ts";

/** A WebSocket a test stands in with: what the page sent (pings left out), opened and closed and told things by the test. */
export class FakeSocket implements SocketLike {
    readyState = 0;
    readonly sent: unknown[] = [];
    onopen: SocketLike["onopen"] = null;
    onmessage: SocketLike["onmessage"] = null;
    onclose: SocketLike["onclose"] = null;
    onerror: SocketLike["onerror"] = null;

    constructor(readonly url: string) {}

    send(data: string): void {
        if (data !== "ping") this.sent.push(JSON.parse(data) as unknown);
    }

    close(code = 1000, reason = ""): void {
        this.readyState = 3;
        this.onclose?.({ code, reason });
    }

    /** The server took the connection. */
    opened(): void {
        this.readyState = 1;
        this.onopen?.({});
    }

    /** The server says `message`. */
    told(message: unknown): void {
        this.onmessage?.({ data: JSON.stringify(message) });
    }
}

/** Fake sockets, each kept as it is made, for a test to drive: `sockets` is what to hand the page. */
export function fakeSockets(): { readonly sockets: SocketMaker; readonly made: FakeSocket[] } {
    const made: FakeSocket[] = [];
    return { made, sockets: url => { const socket = new FakeSocket(url); made.push(socket); return socket; } };
}
