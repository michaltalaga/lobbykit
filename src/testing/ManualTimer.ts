import type { Timer } from "../timer.ts";

/** A timer a test runs by hand: nothing waits for real time. `wait` is the `Timer` to pass in. */
export class ManualTimer {
    /** Every wait asked for so far, in milliseconds, oldest first. */
    readonly asked: number[] = [];
    private readonly running: { readonly milliseconds: number; readonly over: () => void }[] = [];

    readonly wait: Timer = milliseconds => new Promise(resolve => {
        this.asked.push(milliseconds);
        this.running.push({ milliseconds, over: resolve });
    });

    /** How many waits have been asked for and are not over yet. */
    get waiting(): number { return this.running.length; }

    /** The oldest wait still running is over — the oldest of `milliseconds`, where given: of waits that run side by side, the one whose time is up. */
    elapse(milliseconds?: number): void {
        const index = this.running.findIndex(wait => milliseconds === undefined || wait.milliseconds === milliseconds);
        if (index < 0) throw new Error(`ManualTimer: nothing is waiting${milliseconds === undefined ? "" : ` ${milliseconds} ms`}`);
        const [wait] = this.running.splice(index, 1);
        wait!.over();
    }
}

/** Resolves once everything that was ready to run has run: what is under way has gone as far as it can without a timer or an answer. */
export function idle(): Promise<void> {
    return new Promise(resolve => { setTimeout(resolve, 0); });
}
