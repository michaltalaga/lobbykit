import type { Channel, Closed, ConnectionState } from "../client/Channel.ts";
import { Listeners } from "../listeners.ts";
import type { Timer } from "../timer.ts";
import { isMessage, type Lane, type Unsubscribe } from "../wire.ts";
import type { DirectGame, DirectTrouble } from "./DirectGame.ts";
import type { Hello, LineClosed } from "./directWire.ts";
import type { Meeting, MeetingTrouble, PeerNetwork } from "./PeerNetwork.ts";

/** How long the line looks for the game at its code before it says that nobody has answered: the introduction takes a few seconds. */
export const FIND_WAIT = 20_000;

/**
 * A guest's line to a direct game, kept by its creator's browser (`BrowserHost`): it goes to the meeting place with the game's code,
 * says hello to each browser it meets there, and takes the one that answers with the room as the host. From then on it is the page's
 * line to the room, as a WebSocket is to the server: what the room says comes in, what the page says goes to the host alone. When the
 * host's browser goes — a reload, a lost signal — the line waits at the code for it to come back, and takes it up again then.
 *
 * Where nothing answers within `FIND_WAIT`, or the browser met cannot be reached directly, it says so (`trouble`), and goes on waiting.
 */
export class GuestLine implements Channel, DirectGame {
    private meeting: Meeting | null = null;
    private host: string | null = null;
    private current: ConnectionState = "connecting";
    private closedFor: Closed | null = null;
    private troubleOf: DirectTrouble | null = null;
    /** Counts each time it starts looking for the host: a wait that is over says nothing where it has been found, or looked for anew, since. */
    private looking = 0;
    private readonly listeners = new Listeners();

    constructor(readonly code: string, private readonly hello: Hello, private readonly network: PeerNetwork, private readonly timer: Timer, private readonly heard: (message: unknown) => void, private readonly opened: () => void) {}

    get hosting(): boolean { return false; }

    get state(): ConnectionState { return this.current; }

    get closed(): Closed | null { return this.closedFor; }

    get unreliable(): boolean { return this.host !== null && this.meeting?.unreliable(this.host) === true; }

    /** What went wrong looking for the game, while it has not been found: nobody answered, a browser met cannot be reached, no meeting place either. */
    get trouble(): DirectTrouble | null { return this.troubleOf; }

    open(): void {
        if (this.meeting !== null || this.closedFor !== null) return;
        this.meeting = this.network(this.code, {
            met: peer => this.met(peer),
            parted: peer => this.parted(peer),
            heard: (peer, message) => this.heardFrom(peer, message),
            trouble: trouble => this.troubled(trouble),
            reachable: () => this.reachable(),
        });
        this.lookForTheHost();
    }

    send(message: unknown, lane: Lane = "reliable"): boolean {
        if (this.host === null || this.meeting === null) return false;
        this.meeting.say(this.host, message, lane);
        return true;
    }

    close(): void {
        if (this.closedFor !== null) return;
        this.closedFor = { code: 1000, reason: "Closed" };
        this.letGo();
    }

    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    private met(peer: string): void {
        if (this.host === null) this.meeting?.say(peer, this.hello);
    }

    private heardFrom(peer: string, message: unknown): void {
        if (!isMessage(message) || message.t === "hello" || (this.host !== null && peer !== this.host) || this.closedFor !== null) return;
        if (message.t === "closed") {
            const { code, reason } = message as LineClosed;
            this.closedFor = { code: typeof code === "number" ? code : 1000, reason: typeof reason === "string" ? reason : "" };
            return this.letGo();
        }
        if (this.host === null) {
            this.host = peer;
            this.troubleOf = null;
            this.become("open");
            this.opened();
        }
        this.heard(message);
    }

    private parted(peer: string): void {
        if (peer !== this.host || this.closedFor !== null) return;
        this.host = null;
        this.become("connecting");
        this.lookForTheHost();
    }

    private troubled(trouble: MeetingTrouble): void {
        if (this.host !== null || this.closedFor !== null) return;
        this.troubleOf = trouble;
        this.become(this.current);
    }

    /** The meeting place can be reached again: the line looks for the host there afresh, and waits for it as long as at first. */
    private reachable(): void {
        if (this.troubleOf !== "noMeetingPlace" || this.host !== null || this.closedFor !== null) return;
        this.troubleOf = null;
        this.lookForTheHost();
        this.become(this.current);
    }

    private lookForTheHost(): void {
        const looking = ++this.looking;
        void this.timer(FIND_WAIT).then(() => {
            if (looking !== this.looking || this.host !== null || this.closedFor !== null || this.troubleOf !== null) return;
            this.troubleOf = "notFound";
            this.become(this.current);
        });
    }

    private letGo(): void {
        this.host = null;
        this.looking++;
        this.meeting?.leave();
        this.become("closed");
    }

    private become(state: ConnectionState): void {
        this.current = state;
        this.listeners.tell();
    }
}
