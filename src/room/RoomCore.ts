import { type GameMessage, type InTheRoom, isMessage, type Lane, ROOM_CLOSES, type RoomView } from "../wire.ts";
import type { KeptRoom, KeptSeat, Line, RoomControl, RoomHost, RoomRules, RoomTimes } from "./rules.ts";

/** How long a creator whose connection dropped has to come back before the open game is closed: a reload, a lost signal. */
const CREATOR_GRACE = 2 * 60 * 1000;
/** How long a room that has ended is kept, for a player who reloads to see how it ended, before it is cleared. */
const KEPT_AFTER_THE_END = 60 * 60 * 1000;
/** The clean-up's waits where the host says none: half an hour to start, a day without a move. */
const TIMES: RoomTimes = { openFor: 30 * 60_000, abandonAfter: 24 * 3_600_000 };

/** Who comes to the room: their identity, the name they play under, and whether they are an admin. */
export interface Entrant {
    readonly email: string;
    readonly name: string;
    readonly admin: boolean;
}

/** What a connection asks of the room: the version of the game it runs, and whether it takes a free seat (`join`) or watches (`watch`); else its own seat. */
export interface Asking {
    readonly build: string;
    readonly join: boolean;
    readonly watch: boolean;
}

/** The room's answer to a connection: the seat it has (null: it watches) — or why it is turned away, and what it is told first. */
export type Admission = { readonly seat: number | null } | { readonly refused: { readonly code: number; readonly reason: string; readonly first?: unknown } };

export interface RoomCoreOptions {
    readonly times?: RoomTimes;
    /** The game ended or was abandoned while being played: the server keeps its record, if the game keeps any. */
    readonly ended?: (room: KeptRoom, log: RoomHost["log"]) => Promise<void>;
}

/**
 * One room, from the moment it is created until it ends, whoever keeps it — the server's Durable Object, a direct game's creator's
 * browser, memory: its players' connections and choices, the check that every table runs the same version of the game, Ready and the
 * start, and the game's messages passed on — with what the game's rules add (`RoomRules`). It never plays the game: the tables do.
 *
 * It keeps itself through its host after every change (`RoomHost.save`), and cleans up after itself with its host's alarm, where it has
 * one: a game nobody joins is closed after a while (`openFor`), and so is one whose creator has gone; a game with no move for long enough
 * (`abandonAfter`) is abandoned, its players told. Once a game has ended, the room is kept a while, for a player who reloads, then cleared.
 */
export class RoomCore {
    private readonly times: RoomTimes;
    private readonly notReady: Readonly<Record<string, unknown>>;
    private readonly control: RoomControl;

    constructor(private readonly host: RoomHost, private readonly rules: RoomRules, private kept: KeptRoom | null, private readonly options: RoomCoreOptions = {}) {
        this.times = options.times ?? TIMES;
        this.notReady = rules.notReady ?? {};
        const core = this;
        this.control = {
            get room() { return core.mustHave(); },
            get log() { return host.log; },
            now: () => host.now(),
            withSeat: (seat, change) => withSeat(core.mustHave(), seat, change),
            save: room => core.save(room),
            unready: seat => core.unready(seat),
            start: room => core.start(room),
            finish: room => core.finish(room),
            end: because => core.end(because),
            tell: (to, message) => core.tell(to, message),
            tellEveryone: () => core.tellEveryone(),
        };
    }

    /** A new room, set up on `build` for `creator`, who takes the first seat. */
    static newRoom(rules: RoomRules, id: string, build: string, creator: { readonly email: string; readonly name: string }, now: number): KeptRoom {
        const seats: (KeptSeat | null)[] = Array.from({ length: rules.seats }, () => null);
        seats[0] = newSeat(creator, rules.notReady ?? {});
        return { id, build, status: "open", createdAt: now, startedAt: null, endedAt: null, seats, ...rules.room, endedBecause: null, creatorGoneAt: null };
    }

    /** The room as it stands, or null: never set up, or cleared. */
    get room(): KeptRoom | null { return this.kept; }

    /** Takes the room up as its host kept it: on waking. */
    wake(kept: KeptRoom | null): void {
        this.kept = kept;
    }

    /** Sets the room up as `room` — new, its creator in the first seat — and lists it. */
    async create(room: KeptRoom): Promise<void> {
        if (this.kept !== null) throw new Error("This room has been set up already");
        await this.save(room);
        await this.host.wakeAt(this.host.now() + this.times.openFor);
        await this.list();
    }

    /** Closes the room from outside — an admin. A game being played is abandoned; one not started is gone. */
    async close(because: string): Promise<void> {
        const room = this.kept;
        if (room === null || isOver(room)) return;
        await this.end(because);
    }

    /**
     * Whether the room takes `who`, asking as `asking`: their own seat, a free one (`join`, while the room is open), or a place to watch
     * (`watch`). A seat taken is kept at once. `refuseEnded`: a room that has ended takes nobody (a direct game's). `hostSeat`: the seat of
     * the room's host, which nobody comes to from outside (a direct game's creator's).
     */
    async admit(who: Entrant, asking: Asking, { refuseEnded = false, hostSeat = null }: { readonly refuseEnded?: boolean; readonly hostSeat?: number | null } = {}): Promise<Admission> {
        let room = this.kept;
        if (room === null) return { refused: { code: ROOM_CLOSES.gone, reason: "There is no such game" } };
        if (asking.build !== room.build) return { refused: { code: ROOM_CLOSES.update, reason: "Update your game", first: { t: "update", build: room.build } } };
        if (refuseEnded && isOver(room)) return { refused: { code: ROOM_CLOSES.gone, reason: "There is no such game" } };
        const found = who.email === "" ? null : seatOf(room, who.email);
        let seat = found === hostSeat ? null : found;
        const free = room.seats.indexOf(null);
        if (found === null && asking.join && room.status === "open" && free >= 0 && who.name !== "" && who.email !== "") {
            const seats = room.seats.map((each, index) => index === free ? newSeat(who, this.notReady) : each);
            room = await this.save({ ...room, status: seats.includes(null) ? "open" : "settingUp", seats });
            seat = free;
            await this.list();
        }
        if (seat === null && !asking.watch) return { refused: { code: ROOM_CLOSES.full, reason: room.status === "open" ? "Pick a name first" : "This game is full" } };
        return { seat };
    }

    /** A connection the room took (`admit`) is open: another of the same seat is let go, and everybody is told. */
    async entered(line: Line): Promise<void> {
        let room = this.kept;
        if (room === null) return;
        if (line.seat !== null) for (const other of this.host.lines()) if (other !== line && other.seat === line.seat) this.host.close(other, ROOM_CLOSES.elsewhere, "Opened elsewhere");
        if (line.seat === 0 && room.creatorGoneAt !== null) room = await this.save({ ...room, creatorGoneAt: null });
        this.tellEveryone();
    }

    /** A connection said `message`, on `lane`. Somebody watching says nothing the room takes. */
    async heard(line: Line, message: unknown, lane: Lane = "reliable"): Promise<void> {
        const seat = line.seat;
        if (seat === null || this.kept === null || !isMessage(message)) return;
        const said = message as GameMessage;
        switch (said.t) {
            case "choose": return this.choose(seat, said.choice);
            case "ready": return this.ready(seat, said);
            case "unready": return this.unready(seat);
            case "leave": return this.leave(seat);
            case "relay": return this.relay(line, said, lane);
            default: return this.rules.heard?.(this.control, seat, said, line);
        }
    }

    /** A connection has closed: its player is no longer there. One who was getting ready gets ready again when back. */
    async left(line: Line): Promise<void> {
        const seat = line.seat;
        let room = this.kept;
        if (room === null || seat === null || this.isConnected(seat, line)) return;
        if (this.isSetUp(room)) {
            const next = withSeat(room, seat, { ready: false, ...this.notReady });
            const creatorGoneAt = seat === 0 && next.status === "open" ? this.host.now() : room.creatorGoneAt;
            room = await this.save({ ...next, status: next.seats.includes(null) ? "open" : "settingUp", creatorGoneAt });
            if (room.creatorGoneAt !== null) await this.host.wakeAt(Math.min(room.creatorGoneAt + CREATOR_GRACE, room.createdAt + this.times.openFor));
        }
        this.tellEveryone(line);
    }

    /** The host's alarm: the room cleans up after itself. */
    async alarm(): Promise<void> {
        const room = this.kept;
        if (room === null) return;
        const now = this.host.now();
        const { openFor, abandonAfter } = this.times;
        if (isOver(room)) {
            if (now >= (room.endedAt ?? now) + KEPT_AFTER_THE_END) await this.clear();
            else await this.host.wakeAt((room.endedAt ?? now) + KEPT_AFTER_THE_END);
            return;
        }
        if (room.status === "playing") {
            const lastMove = Math.max(room.startedAt ?? now, this.host.log.last()?.at ?? 0);
            if (now >= lastMove + abandonAfter) await this.end(`No move for ${Math.round(abandonAfter / 3_600_000)} hours`);
            else await this.host.wakeAt(lastMove + abandonAfter);
            return;
        }
        const creatorGone = room.creatorGoneAt !== null && !this.isConnected(0) ? room.creatorGoneAt + CREATOR_GRACE : Infinity;
        const deadline = Math.min(room.createdAt + openFor, creatorGone);
        if (now >= deadline) await this.end(deadline === creatorGone ? `${room.seats[0]?.name ?? "The creator"} left` : "Nobody joined in time");
        else await this.host.wakeAt(deadline);
    }

    /** Whether a player is connected at `seat` now — but on `closing`, which is going. */
    isConnected(seat: number, closing?: Line): boolean {
        return this.host.lines().some(line => line !== closing && line.seat === seat);
    }

    private async choose(seat: number, said: unknown): Promise<void> {
        const room = this.mustHave();
        if (!this.isSetUp(room)) return;
        const choice = this.rules.choice === undefined ? said ?? null : this.rules.choice(said);
        if (choice === null || choice === undefined) return;
        const next = withSeat(room, seat, { choice, ready: false, ...this.notReady });
        await this.save(this.inAPhase(next) ? { ...next, status: "settingUp" } : next);
        this.tellEveryone();
    }

    private async ready(seat: number, said: GameMessage): Promise<void> {
        const room = this.mustHave();
        const own = room.seats[seat];
        if (!this.isSetUp(room) || own == null || own.choice === null) return;
        const carried = this.rules.ready === undefined ? {} : this.rules.ready(said, own);
        if (carried === null) return;
        let next = withSeat(room, seat, { ...this.notReady, ...carried, ready: true });
        const allReady = next.seats.every(each => each !== null && each.ready);
        const phase = this.rules.phases?.[0];
        if (allReady && phase === undefined) return this.start(next);
        if (allReady && phase !== undefined) next = { ...next, status: phase };
        await this.save(next);
        this.tellEveryone();
        if (allReady) await this.rules.allReady?.(this.control);
    }

    private async unready(seat: number): Promise<void> {
        const room = this.mustHave();
        if (!this.isSetUp(room)) return;
        const next = withSeat(room, seat, { ready: false, ...this.notReady });
        await this.save({ ...next, status: next.seats.includes(null) ? "open" : "settingUp" });
        this.tellEveryone();
    }

    private async leave(seat: number): Promise<void> {
        const room = this.mustHave();
        const name = room.seats[seat]?.name ?? "A player";
        if (room.status === "playing") return this.end(`${name} left the match`);
        if (!this.isSetUp(room)) return;
        // The creator leaving ends the game; another leaving frees the seat for somebody else.
        if (seat === 0) return this.end(`${name} left`);
        for (const line of this.host.lines()) if (line.seat === seat) this.host.close(line, ROOM_CLOSES.ended, "You left the game");
        const seats = room.seats.map((each, index) => index === seat || each === null ? null : { ...each, ready: false, ...this.notReady });
        await this.save({ ...room, status: "open", seats });
        await this.list();
        this.tellEveryone();
    }

    /** A player's message for another seat, or for everybody else, passed on as it is, on the lane it came on. */
    private relay(line: Line, said: GameMessage, lane: Lane): void {
        const { to, m } = said;
        if (this.rules.relay === false || !isMessage(m) || (to !== "others" && typeof to !== "number")) return;
        const out = { t: "from", seat: line.seat, m };
        for (const other of this.host.lines()) if (other !== line && (to === "others" ? other.seat !== line.seat : other.seat === to)) this.host.send(other, out, lane);
    }

    private async start(room: KeptRoom): Promise<void> {
        const now = this.host.now();
        await this.save({ ...room, status: "playing", startedAt: now });
        await this.host.wakeAt(now + this.times.abandonAfter);
        await this.list();
        this.tellEveryone();
    }

    private async finish(room: KeptRoom): Promise<void> {
        const wasPlaying = this.mustHave().status === "playing";
        const ended = await this.save({ ...room, status: "over", endedAt: room.endedAt ?? this.host.now() });
        await this.options.ended?.(ended, this.host.log);
        if (wasPlaying) {
            await this.unlist();
            await this.host.wakeAt(this.host.now() + KEPT_AFTER_THE_END);
            this.tellEveryone();
        }
    }

    /** Ends the room: a game being played is abandoned (its record kept, where there is one); one not started is gone. Everybody is told, and let go. */
    private async end(because: string): Promise<void> {
        const room = this.kept;
        if (room === null) return;
        const wasPlaying = room.status === "playing";
        const ended = await this.save({ ...room, status: "abandoned", endedBecause: because, endedAt: this.host.now() });
        if (wasPlaying) await this.options.ended?.(ended, this.host.log);
        await this.unlist();
        this.tellEveryone();
        for (const line of this.host.lines()) this.host.close(line, ROOM_CLOSES.ended, because.slice(0, 100));
        if (wasPlaying) await this.host.wakeAt(this.host.now() + KEPT_AFTER_THE_END);
        else await this.clear();
    }

    private async clear(): Promise<void> {
        this.kept = null;
        await this.host.clear();
    }

    /** Tells the lobby of the room as it stands now — not while it is in a step of the game's own, or has ended. */
    private async list(): Promise<void> {
        const room = this.kept;
        if (room === null || this.host.list === undefined || isOver(room) || this.inAPhase(room)) return;
        await this.host.list({
            id: room.id, status: room.status as "open" | "settingUp" | "playing", players: room.seats.map(seat => seat === null ? null : { email: seat.email, name: seat.name }),
            ...this.rules.listing?.(room), createdAt: room.createdAt, startedAt: room.startedAt,
        });
    }

    private async unlist(): Promise<void> {
        if (this.kept !== null) await this.host.unlist?.(this.kept.id);
    }

    private async save(room: KeptRoom): Promise<KeptRoom> {
        this.kept = room;
        await this.host.save(room);
        return room;
    }

    /** Sends each connection the room as it stands, as it sees it — but `closing`, which is going. */
    private tellEveryone(closing?: Line): void {
        const room = this.kept;
        if (room === null) return;
        const lines = this.host.lines().filter(line => line !== closing);
        const connected = room.seats.map((_, seat) => lines.some(line => line.seat === seat));
        const extra = this.rules.view?.(room, this.host.log) ?? {};
        for (const line of lines) {
            const you: InTheRoom = line.seat === null ? { watching: true, admin: line.admin } : { seat: line.seat };
            this.host.send(line, { t: "room", room: this.viewOf(room, you, connected, extra) }, "reliable");
        }
    }

    private tell(to: number | "watchers" | Line, message: GameMessage): void {
        for (const line of this.host.lines()) {
            const told = typeof to === "number" ? line.seat === to : to === "watchers" ? line.seat === null : line === to;
            if (told) this.host.send(line, message, "reliable");
        }
    }

    private viewOf(room: KeptRoom, you: InTheRoom, connected: readonly boolean[], extra: Readonly<Record<string, unknown>>): RoomView {
        const seen = (seat: KeptSeat | null, index: number) => seat === null ? null : { name: seat.name, choice: seat.choice, ready: seat.ready, ...this.rules.seatView?.(seat), connected: connected[index] };
        return { id: room.id, status: room.status, build: room.build, seats: room.seats.map(seen), you, ...extra, endedBecause: room.endedBecause };
    }

    /** Whether the room is still being set up: its players may still choose, get Ready and change their minds. */
    private isSetUp(room: KeptRoom): boolean {
        return room.status === "open" || room.status === "settingUp" || this.inAPhase(room);
    }

    private inAPhase(room: KeptRoom): boolean {
        return this.rules.phases?.includes(room.status) === true;
    }

    private mustHave(): KeptRoom {
        if (this.kept === null) throw new Error("The room is not set up");
        return this.kept;
    }
}

/** Whether the room has ended: over, or abandoned. */
export function isOver(room: KeptRoom): boolean {
    return room.status === "over" || room.status === "abandoned";
}

function newSeat({ email, name }: { readonly email: string; readonly name: string }, notReady: Readonly<Record<string, unknown>>): KeptSeat {
    return { email, name, choice: null, ready: false, ...notReady };
}

function seatOf(room: KeptRoom, email: string): number | null {
    const seat = room.seats.findIndex(each => each?.email === email);
    return seat < 0 ? null : seat;
}

function withSeat(room: KeptRoom, seat: number, change: Readonly<Record<string, unknown>>): KeptRoom {
    const kept = room.seats[seat];
    if (kept == null) return room;
    return { ...room, seats: room.seats.map((each, index) => index === seat ? { ...kept, ...change } : each) };
}
