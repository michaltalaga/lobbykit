import type { Lane } from "../wire.ts";
import { MemoryLog } from "./MemoryLog.ts";
import { type Asking, type Entrant, RoomCore, type RoomCoreOptions } from "./RoomCore.ts";
import type { KeptRoom, Line, Listing, RoomHost, RoomRules } from "./rules.ts";

/** A connection to a room in memory: what it was sent, in order, on which lane, and how it was closed. */
export class MemoryLine implements Line {
    readonly received: unknown[] = [];
    readonly lanes: Lane[] = [];
    closed: { readonly code: number; readonly reason: string } | null = null;

    constructor(private readonly room: MemoryRoom, readonly seat: number | null, readonly email: string, readonly admin: boolean) {}

    /** Says `message` to the room, on `lane`. */
    say(message: unknown, lane: Lane = "reliable"): Promise<void> {
        return this.room.said(this, JSON.parse(JSON.stringify(message)) as unknown, lane);
    }

    /** Closes the connection from this end. */
    leave(): Promise<void> {
        return this.room.left(this);
    }

    /** What it was sent that says it is `t`, in order. */
    told<T = { readonly t: string; readonly [field: string]: unknown }>(t: string): T[] {
        return this.received.filter(message => (message as { t?: unknown }).t === t) as T[];
    }
}

/**
 * A room kept in memory, entered by connections of the test's own: the same room the server and a direct game keep (`RoomCore`), with
 * a game's rules — for a game's tests of its rules, and the package's own. Time is the test's (`clock`), and the alarm is rung by hand.
 */
export class MemoryRoom implements RoomHost {
    readonly core: RoomCore;
    readonly log: MemoryLog;
    readonly listings: (Listing | null)[] = [];
    /** When the room asked to be woken last, or null. */
    alarmAt: number | null = null;
    cleared = false;
    private readonly open: MemoryLine[] = [];
    private work: Promise<void> = Promise.resolve();

    constructor(rules: RoomRules, private readonly clock: () => number = () => 0, options: RoomCoreOptions = {}) {
        this.log = new MemoryLog(clock);
        this.core = new RoomCore(this, rules, null, options);
    }

    /** Sets a room up on `build` for `creator`, in its first seat. */
    async create(rules: RoomRules, build: string, creator: { readonly email: string; readonly name: string }, id = "room-1"): Promise<void> {
        await this.core.create(RoomCore.newRoom(rules, id, build, creator, this.clock()));
    }

    get room(): KeptRoom | null { return this.core.room; }

    /** A connection as `who`, asking as `asking`: open, or closed with why the room would not have it. */
    enter(who: Partial<Entrant> & { readonly email: string }, asking: Partial<Asking> = {}): Promise<MemoryLine> {
        return this.take(async () => {
            const admission = await this.core.admit({ name: who.email, admin: false, ...who }, { build: this.room?.build ?? "", join: false, watch: false, ...asking });
            const line = new MemoryLine(this, "seat" in admission ? admission.seat : null, who.email, who.admin ?? false);
            if ("refused" in admission) {
                if (admission.refused.first !== undefined) line.received.push(admission.refused.first);
                line.closed = { code: admission.refused.code, reason: admission.refused.reason };
                return line;
            }
            this.open.push(line);
            await this.core.entered(line);
            return line;
        });
    }

    /** Rings the room's alarm. */
    alarm(): Promise<void> {
        return this.take(() => this.core.alarm());
    }

    said(line: MemoryLine, message: unknown, lane: Lane): Promise<void> {
        return this.take(() => line.closed === null ? this.core.heard(line, message, lane) : undefined);
    }

    left(line: MemoryLine): Promise<void> {
        return this.take(async () => {
            if (!this.drop(line)) return;
            line.closed = { code: 1000, reason: "Closed" };
            await this.core.left(line);
        });
    }

    save(): void {}

    clear(): void {
        this.cleared = true;
    }

    lines(): readonly Line[] {
        return this.open;
    }

    send(line: Line, message: unknown, lane: Lane): void {
        const to = line as MemoryLine;
        to.received.push(JSON.parse(JSON.stringify(message)) as unknown);
        to.lanes.push(lane);
    }

    close(line: Line, code: number, reason: string): void {
        const to = line as MemoryLine;
        if (!this.drop(to)) return;
        to.closed = { code, reason };
    }

    now(): number {
        return this.clock();
    }

    wakeAt(at: number): void {
        this.alarmAt = at;
    }

    async list(listing: Listing): Promise<void> {
        this.listings.push(listing);
    }

    async unlist(): Promise<void> {
        this.listings.push(null);
    }

    private drop(line: MemoryLine): boolean {
        const index = this.open.indexOf(line);
        if (index < 0) return false;
        this.open.splice(index, 1);
        return true;
    }

    /** What comes in is taken one at a time, in order, as a room takes it. */
    private take<T>(work: () => T | Promise<T>): Promise<T> {
        const done = this.work.then(work);
        this.work = done.then(() => {}, () => {});
        return done;
    }
}
