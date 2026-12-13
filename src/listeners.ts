import type { Unsubscribe } from "./wire.ts";

/** Those who follow something: told, in the order they came, each time it changes. */
export class Listeners<Args extends unknown[] = []> {
    private listeners: readonly ((...args: Args) => void)[] = [];

    add(listener: (...args: Args) => void): Unsubscribe {
        this.listeners = [...this.listeners, listener];
        return () => { this.listeners = this.listeners.filter(each => each !== listener); };
    }

    tell(...args: Args): void {
        for (const listener of this.listeners) listener(...args);
    }
}
