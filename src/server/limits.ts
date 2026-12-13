/** How much a caller may do: messages to a room, rooms created, TURN credentials asked for. */
export interface Limits {
    /** How many messages a connection to a room may say in a burst, and how many a second it gets back. Past that it is closed (`ROOM_CLOSES.tooMany`), and may come back. */
    readonly messagesInABurst: number;
    readonly messagesPerSecond: number;
    /** How many rooms one caller may create in an hour, of each game. */
    readonly roomsPerHour: number;
    /** How many times one caller may ask for TURN credentials in an hour. */
    readonly turnPerHour: number;
}

/** Generous for players, a wall for a script: a turn-based game says a message now and then, a real-time one tens a second over a direct line, and a few a second at most over the relay. */
export const LIMITS: Limits = { messagesInABurst: 200, messagesPerSecond: 40, roomsPerHour: 60, turnPerHour: 120 };

/** A bucket of tokens: one taken for each thing done, filled again at a rate, never above its size. */
export class TokenBucket {
    private tokens: number;
    private at: number;

    constructor(private readonly size: number, private readonly perSecond: number, now: number) {
        this.tokens = size;
        this.at = now;
    }

    /** Takes a token — or false: there is none left. */
    take(now: number): boolean {
        this.tokens = Math.min(this.size, this.tokens + (now - this.at) / 1000 * this.perSecond);
        this.at = now;
        if (this.tokens < 1) return false;
        this.tokens -= 1;
        return true;
    }
}

/** Counts what each caller did in the last hour (kept in memory: a Durable Object woken again forgets, and counts from naught). */
export class HourlyCount {
    private readonly times = new Map<string, number[]>();

    /** Counts one more for `who` — or false: they did as many as `most` in the last hour. */
    take(who: string, most: number, now: number): boolean {
        const recent = (this.times.get(who) ?? []).filter(at => at > now - 3_600_000);
        if (recent.length >= most) {
            this.times.set(who, recent);
            return false;
        }
        recent.push(now);
        this.times.set(who, recent);
        return true;
    }
}
