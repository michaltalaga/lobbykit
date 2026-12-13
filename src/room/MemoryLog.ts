import type { RoomLog, Run } from "./rules.ts";

/** A room's log kept in memory, its runs as they came: for a room in memory, and for a direct game's, which keeps them in the browser with the room. */
export class MemoryLog implements RoomLog {
    private readonly kept: Run[];

    constructor(private readonly clock: () => number, runs: readonly Run[] = [], private readonly changed: () => void = () => {}) {
        this.kept = [...runs];
    }

    next(seat: number): number {
        return this.kept.filter(run => run.seat === seat).reduce((next, run) => Math.max(next, run.from + run.entries.length), 0);
    }

    append(seat: number, from: number, entries: readonly unknown[], round: number): void {
        this.kept.push({ seat, from, entries: [...entries], at: this.clock(), round });
        this.changed();
    }

    bySeat(): unknown[][] {
        const bySeat: unknown[][] = [];
        for (const run of [...this.kept].sort((one, other) => one.seat - other.seat || one.from - other.from)) (bySeat[run.seat] ??= []).push(...run.entries);
        return bySeat;
    }

    /** Every entry, seat by seat, for `seats` seats: none for a seat that has none yet. */
    bySeatOf(seats: number): unknown[][] {
        const bySeat = this.bySeat();
        return Array.from({ length: seats }, (_, seat) => bySeat[seat] ?? []);
    }

    runs(): Run[] {
        return [...this.kept];
    }

    last(): Run | null {
        return this.kept.reduce<Run | null>((latest, run) => latest === null || run.at >= latest.at ? run : latest, null);
    }
}
