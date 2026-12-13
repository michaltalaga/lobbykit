import type { JsonValue, MessageAction, Room } from "@trystero-p2p/nostr";
import type { Lane } from "../wire.ts";
import type { Meeting, MeetingHandlers, PeerNetwork } from "./PeerNetwork.ts";

export interface TrysteroNetworkOptions {
    /** The game's name among the apps that meet on the same relays: the relays two browsers meet on are picked from it, alike at both. */
    readonly appId: string;
    /** The name of the one action every reliable message goes by (trystero's `makeAction`): at most 12 bytes. */
    readonly action?: string;
    /**
     * How many relays a browser goes to at once, of trystero's thirty: the same ones at both browsers, picked from the app's name. Any one
     * of them both reach is enough to meet; ten rather than trystero's five, so that a network that keeps a few out, or a few relays
     * gone, do not keep the two apart.
     */
    readonly relays?: number;
    /**
     * Servers that relay a line two browsers cannot make directly (TURN), asked for each time a meeting starts: where the game's server
     * hands out short-lived credentials (`ServerClient.iceServers`). Left out, or null, there are none: some strict networks then
     * cannot play directly.
     */
    readonly iceServers?: () => Promise<readonly RTCIceServer[] | null>;
    /** Whether an unreliable lane is opened to each peer, beside the reliable one: yes, unless false. */
    readonly unreliable?: boolean;
}

/** How often a browser that could reach no relay looks whether one is reached now: trystero goes on trying them meanwhile. */
const LOOK_AGAIN_EVERY = 3_000;
/**
 * The unreliable lane's data channel, on the peer connection trystero made: negotiated by both browsers alike — the same id — so that it
 * needs no offer of its own and is never announced to the other end, whose trystero would take any channel it is offered for its own.
 * Trystero's own channel takes an id of 0 or 1.
 */
const UNRELIABLE = { label: "lobbykit-unreliable", id: 64 } as const;

/** The unreliable lane to a peer, on the connection it was opened on. */
interface UnreliableLane {
    readonly connection: RTCPeerConnection;
    readonly channel: RTCDataChannel;
}

/**
 * The meeting place of direct games: trystero (MIT), its Nostr strategy. The browsers with the same code meet in the room the code names
 * on public Nostr relays (picked from the app's name, so alike at both), which pass the connection offers and answers — encrypted with a
 * key drawn from the code (`password`), so neither the relays nor anybody without the code reads or answers them — and then talk on
 * WebRTC data channels between them alone: trystero's, reliable and in order, and one of the package's own on the same connection,
 * unreliable and in no order (`UNRELIABLE`), until which the unreliable lane goes reliably. Free public STUN servers (trystero's own)
 * tell each browser how it is seen from outside; a TURN server relays a line that cannot be made directly only where `iceServers` gives
 * one. Nobody registers anywhere. The library is loaded only once a meeting starts.
 *
 * Where no relay can be reached at first, it says so (`noMeetingPlace`, the cause in the console) and says when one is (`reachable`):
 * trystero tries each again meanwhile, a while later each time.
 */
export function trysteroNetwork(options: TrysteroNetworkOptions): PeerNetwork {
    return (code, handlers) => new TrysteroMeeting(code, handlers, options);
}

class TrysteroMeeting implements Meeting {
    private room: Room | null = null;
    private action: MessageAction<JsonValue> | null = null;
    private left = false;
    /** What was said reliably, in order: each said once the one before it is on its way. */
    private saying: Promise<void> = Promise.resolve();
    /** While no relay could be reached: the look, now and then, whether one is. */
    private lookingAgain: ReturnType<typeof setInterval> | null = null;
    private readonly lanes = new Map<string, UnreliableLane>();

    constructor(code: string, private readonly handlers: MeetingHandlers, private readonly options: TrysteroNetworkOptions) {
        void this.join(code);
    }

    say(peer: string, message: unknown, lane: Lane = "reliable"): void {
        if (this.left) return;
        if (lane === "unreliable") {
            const unreliable = this.openLane(peer);
            if (unreliable !== null) {
                try { unreliable.channel.send(JSON.stringify(message)); } catch { /* lost, as it may be */ }
                return;
            }
        }
        const action = this.action;
        if (action === null) return;
        this.saying = this.saying.then(() => action.send(message as JsonValue, { target: peer })).catch(() => {});
    }

    unreliable(peer: string): boolean {
        return this.openLane(peer) !== null;
    }

    leave(): void {
        if (this.left) return;
        this.left = true;
        this.stopLooking();
        for (const { channel } of this.lanes.values()) channel.close();
        this.lanes.clear();
        const room = this.room;
        if (room !== null) void this.saying.then(() => room.leave()).catch(() => {});
    }

    private async join(code: string): Promise<void> {
        let trystero: typeof import("@trystero-p2p/nostr");
        let iceServers: readonly RTCIceServer[] | null = null;
        try {
            [trystero, iceServers] = await Promise.all([import("@trystero-p2p/nostr"), this.options.iceServers?.().catch(() => null) ?? Promise.resolve(null)]);
        } catch (error) {
            console.warn("A direct game could not be started: what it needs did not load.", error);
            this.handlers.trouble("notStarted");
            return;
        }
        if (this.left) return;
        const { joinRoom, getRelaySockets } = trystero;
        const handlers = this.handlers;
        try {
            // Each tab a browser of its own, with no identity kept: who a player is, is a direct game's own business (its seats' keys).
            const turnConfig = iceServers?.flatMap(server => server.urls === undefined ? [] : [{ urls: server.urls, username: server.username, credential: server.credential }]);
            const room = joinRoom({ appId: this.options.appId, password: code, identity: "none", relayConfig: { redundancy: this.options.relays ?? 10 }, ...(turnConfig === undefined || turnConfig.length === 0 ? {} : { turnConfig }) }, code);
            const action = room.makeAction<JsonValue>(this.options.action ?? "lk");
            room.onPeerJoin(({ peerId }) => {
                if (this.options.unreliable !== false) this.openLane(peerId);
                handlers.met(peerId);
            });
            room.onPeerLeave(({ peerId }) => {
                this.lanes.get(peerId)?.channel.close();
                this.lanes.delete(peerId);
                handlers.parted(peerId);
            });
            action.onMessage((data, { peerId }) => handlers.heard(peerId, data, "reliable"));
            room.onError(error => {
                if (error.code === "peer-connect-failed") handlers.trouble("cannotConnect");
                else if (error.code === "relay-failed") {
                    console.warn("A direct game: none of the relays that introduce two browsers could be reached.", error.message, error.cause);
                    handlers.trouble("noMeetingPlace");
                    this.lookAgain(() => Object.values(getRelaySockets()).some(socket => socket.readyState === WebSocket.OPEN));
                }
            });
            this.room = room;
            this.action = action;
        } catch (error) {
            console.warn("A direct game could not be started in this page.", error);
            handlers.trouble("notStarted");
        }
    }

    /**
     * The unreliable lane to `peer`, open — or null, while it is being opened or cannot be: it is opened on trystero's connection to the
     * peer, and opened anew where trystero has made the connection anew.
     */
    private openLane(peer: string): UnreliableLane | null {
        if (this.options.unreliable === false || this.room === null || this.left) return null;
        const connection = this.room.getPeers()[peer]?.connection ?? null;
        if (connection === null) return null;
        let lane = this.lanes.get(peer);
        if (lane === undefined || lane.connection !== connection) {
            lane?.channel.close();
            try {
                const channel = connection.createDataChannel(UNRELIABLE.label, { negotiated: true, id: UNRELIABLE.id, ordered: false, maxRetransmits: 0 });
                channel.onmessage = event => {
                    if (typeof event.data !== "string") return;
                    let message: unknown;
                    try {
                        message = JSON.parse(event.data);
                    } catch {
                        return;
                    }
                    if (this.lanes.get(peer)?.channel === channel) this.handlers.heard(peer, message, "unreliable");
                };
                lane = { connection, channel };
                this.lanes.set(peer, lane);
            } catch {
                return null;
            }
        }
        return lane.channel.readyState === "open" ? lane : null;
    }

    /** Looks now and then whether a relay is reached, until one is: then says so. */
    private lookAgain(reached: () => boolean): void {
        if (this.lookingAgain !== null || this.left) return;
        this.lookingAgain = setInterval(() => {
            if (!reached()) return;
            this.stopLooking();
            this.handlers.reachable();
        }, LOOK_AGAIN_EVERY);
    }

    private stopLooking(): void {
        if (this.lookingAgain !== null) clearInterval(this.lookingAgain);
        this.lookingAgain = null;
    }
}
