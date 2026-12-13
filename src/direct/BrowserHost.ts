import type { RoomDoor } from "../client/Channel.ts";
import { Listeners } from "../listeners.ts";
import { MemoryLog } from "../room/MemoryLog.ts";
import { isOver, RoomCore } from "../room/RoomCore.ts";
import type { KeptRoom, KeptSeat, Line, RoomHost, RoomRules } from "../room/rules.ts";
import { isMessage, type Lane, type Unsubscribe } from "../wire.ts";
import type { DirectGame } from "./DirectGame.ts";
import type { DirectGames, HostedRoom, HostedSeat, KeptDirectGame } from "./DirectGames.ts";
import type { FromTheHost, Hello } from "./directWire.ts";
import type { Meeting, MeetingTrouble, PeerNetwork } from "./PeerNetwork.ts";
import { TableLine, type TableHost } from "./TableLine.ts";

/** The longest name a player plays under. */
const LONGEST_NAME = 24;

/** A guest's browser seated in the room: a line of the room's, on a peer of the meeting place. */
interface GuestSeat extends Line {
    readonly peer: string;
}

/** A direct game a browser hosts: as it keeps it, with its room. */
export type HostedGame = KeptDirectGame & { readonly room: HostedRoom };

/**
 * A direct game's room, kept by its creator's browser in place of the server — the same room the server keeps (`RoomCore`), with the
 * game's rules, and nobody watching: the seats — the creator's, and the guests' once they join with the code —, their choices and Ready,
 * the check that every table runs the same version of the game, and the game's messages passed on. It never plays the game: every
 * table does, the creator's here as any table does (its `door`), the guests' over the line their browser makes to this one (`GuestLine`).
 *
 * Its room is kept in the browser after every change (`DirectGames`): the creator back after a reload hosts it again, as it was, and a
 * guest's browser, waiting at the code, takes the line up again; a guest back is given what the room keeps. Nothing is recorded: no
 * server sees a direct game. Its creator's leaving ends it.
 */
export class BrowserHost implements RoomHost, TableHost, DirectGame {
    readonly core: RoomCore;
    readonly log: MemoryLog;
    private readonly game: KeptDirectGame;
    private meeting: Meeting | null = null;
    private table: TableLine | null = null;
    /** The browsers met at the code, each with the seat it said hello for — or null: not yet, or refused. */
    private readonly guests = new Map<string, GuestSeat | null>();
    /** What comes in is taken one message at a time, in order, as a room takes it. */
    private work: Promise<void> = Promise.resolve();
    private troubleOf: MeetingTrouble | null = null;
    private readonly listeners = new Listeners();

    constructor(game: HostedGame, private readonly network: PeerNetwork, private readonly games: DirectGames, private readonly rules: RoomRules, private readonly clock: () => number = Date.now) {
        const { room, ...kept } = game;
        this.game = { ...kept, room: null };
        this.log = new MemoryLog(clock, room.answers.map((entries, seat) => ({ seat, from: 0, entries, at: 0, round: 0 })), () => this.persist());
        this.core = new RoomCore(this, rules, keptOf(room, game.at));
    }

    /** A new direct game, set up on `build` for its creator — `as`, whose browser's key is `key` — at its first seat. */
    static newGame(rules: RoomRules, code: string, as: string, key: string, build: string, now = 0): HostedGame {
        const room = hostedOf(RoomCore.newRoom(rules, code, build, { email: key, name: as }, now), Array.from({ length: rules.seats }, () => []));
        return { code, as, key, against: null, status: "open", at: 0, room };
    }

    get code(): string { return this.game.code; }

    get hosting(): boolean { return true; }

    /** What went wrong: a guest's browser met at the code cannot be reached directly, or no meeting place can be reached. */
    get trouble(): MeetingTrouble | null { return this.troubleOf; }

    get unreliableToGuests(): boolean {
        const peers = [...this.guests.values()].filter(guest => guest !== null).map(guest => guest.peer);
        return peers.length > 0 && peers.every(peer => this.meeting?.unreliable(peer) === true);
    }

    /** The door the creator's own page enters the room by: a line within the page. */
    readonly door: RoomDoor = (heard, opened) => new TableLine(this, this.core.room?.seats[0]?.email ?? this.game.key, heard, opened);

    /** Waits at the code for the guests' browsers. */
    start(): void {
        if (this.meeting !== null) return;
        this.meeting = this.network(this.code, {
            met: () => {},
            parted: peer => this.take(() => this.parted(peer)),
            heard: (peer, message, lane) => this.take(() => this.heardFrom(peer, message, lane)),
            trouble: trouble => this.troubled(trouble),
            reachable: () => this.reachable(),
        });
    }

    /** No longer waits at the code, once what came in has been taken and what it says is on its way. The game is kept, to be hosted again. */
    stop(): void {
        this.take(() => {
            this.meeting?.leave();
            this.meeting = null;
        });
    }

    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    tableOpened(line: TableLine): void {
        this.table = line;
        this.take(() => this.core.entered(line));
    }

    tableSaid(line: TableLine, message: unknown, lane: Lane): void {
        this.take(() => this.core.heard(line, message, lane));
    }

    tableClosed(line: TableLine): void {
        if (this.table !== line) return;
        this.table = null;
        this.take(() => this.core.left(line));
    }

    // ---- what the room needs of the browser it runs in ----

    save(room: KeptRoom): void {
        this.persist(room);
    }

    clear(): void {
        this.games.forget(this.game.code, this.game.as);
    }

    lines(): readonly Line[] {
        const guests = [...this.guests.values()].filter(guest => guest !== null);
        return this.table === null ? guests : [this.table, ...guests];
    }

    send(line: Line, message: unknown, lane: Lane): void {
        if (line === this.table) this.table.deliver(message);
        else this.sayTo((line as GuestSeat).peer, message as FromTheHost, lane);
    }

    /** Closes a guest's line, as the server closes a WebSocket. The creator's own page is never closed by its room: it is the page itself. */
    close(line: Line, code: number, reason: string): void {
        if (line === this.table) return;
        this.closeTheLine((line as GuestSeat).peer, code, reason);
    }

    now(): number {
        return this.clock();
    }

    wakeAt(): void {}

    // ---- the guests ----

    private take(work: () => void | Promise<void>): void {
        this.work = this.work.then(work).catch(error => console.error("A direct game's room:", error));
    }

    private troubled(trouble: MeetingTrouble): void {
        // A guest's browser that cannot be reached matters only while no guest is here.
        if (trouble === "cannotConnect" && [...this.guests.values()].some(guest => guest !== null)) return;
        this.troubleOf = trouble;
        this.listeners.tell();
    }

    /** The meeting place can be reached again: the guests can find the game now. */
    private reachable(): void {
        if (this.troubleOf !== "noMeetingPlace") return;
        this.troubleOf = null;
        this.listeners.tell();
    }

    private heardFrom(peer: string, message: unknown, lane: Lane): void | Promise<void> {
        if (!isMessage(message)) return;
        if (message.t === "hello") return this.hello(peer, message as Hello);
        const guest = this.guests.get(peer);
        if (guest != null) return this.core.heard(guest, message, lane);
    }

    /** A browser met at the code says who it is: a guest joining, a guest back — or somebody with no seat here. */
    private async hello(peer: string, { name, key, build, join }: Hello): Promise<void> {
        if (this.guests.get(peer) != null) return;
        const typed = typeof name === "string" ? name.trim().slice(0, LONGEST_NAME) : "";
        const email = typeof key === "string" ? key : "";
        const admission = await this.core.admit({ email, name: typed, admin: false }, { build: typeof build === "string" ? build : "", join: join === true, watch: false }, { refuseEnded: true, hostSeat: 0 });
        if ("refused" in admission) {
            if (admission.refused.first !== undefined) this.sayTo(peer, admission.refused.first as FromTheHost);
            return this.closeTheLine(peer, admission.refused.code, admission.refused.reason);
        }
        const guest: GuestSeat = { peer, seat: admission.seat, email, admin: false };
        this.guests.set(peer, guest);
        if (this.troubleOf === "cannotConnect") {
            this.troubleOf = null;
            this.listeners.tell();
        }
        await this.core.entered(guest);
    }

    private async parted(peer: string): Promise<void> {
        const guest = this.guests.get(peer);
        this.guests.delete(peer);
        if (guest != null) await this.core.left(guest);
    }

    private sayTo(peer: string, message: FromTheHost, lane: Lane = "reliable"): void {
        this.meeting?.say(peer, message, lane);
    }

    private closeTheLine(peer: string, code: number, reason: string): void {
        this.sayTo(peer, { t: "closed", code, reason });
        this.guests.set(peer, null);
    }

    /** Keeps the room as it stands, in the browser — or forgets the game, once it has ended. */
    private persist(room: KeptRoom | null = this.core.room): void {
        if (room === null) return;
        if (isOver(room)) {
            this.games.forget(this.game.code, this.game.as);
            return;
        }
        const against = room.seats.slice(1).find(seat => seat !== null)?.name ?? null;
        this.games.keep({ ...this.game, against, status: room.status, room: hostedOf(room, this.log.bySeatOf(this.rules.seats)) });
    }
}

/** The room as the package keeps it, from the room as the browser kept it — by this version, or an earlier one that kept no times. */
function keptOf(hosted: HostedRoom, at: number): KeptRoom {
    const { code, build, status, seats, answers: _answers, endedBecause, createdAt, startedAt, endedAt, ...game } = hosted;
    return {
        id: code, build, status, createdAt: typeof createdAt === "number" ? createdAt : at,
        startedAt: typeof startedAt === "number" ? startedAt : status === "playing" ? at : null, endedAt: typeof endedAt === "number" ? endedAt : null,
        seats: seats.map(seat => seat === null ? null : keptSeatOf(seat)), ...game, endedBecause, creatorGoneAt: null,
    };
}

/** The room as the browser keeps it: its seats by their players' keys, with the room's log, seat by seat (`answers`). */
function hostedOf(room: KeptRoom, answers: readonly (readonly unknown[])[]): HostedRoom {
    const { id, build, status, seats, endedBecause, creatorGoneAt: _creatorGoneAt, ...rest } = room;
    return { code: id, build, status, seats: seats.map(seat => seat === null ? null : hostedSeatOf(seat)), answers, ...rest, endedBecause };
}

function keptSeatOf({ key, ...rest }: HostedSeat): KeptSeat {
    return { email: key, ...rest } as KeptSeat;
}

function hostedSeatOf({ email, ...rest }: KeptSeat): HostedSeat {
    return { key: email, ...rest } as HostedSeat;
}
