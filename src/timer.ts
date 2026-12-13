/**
 * The one source of time: waits that many milliseconds. A page passes in real time; a test passes in a timer it runs by hand
 * (`ManualTimer`, in `lobbykit/testing`), so that waits — connecting again, keeping a socket alive, looking for a game — can be stepped through.
 */
export type Timer = (milliseconds: number) => Promise<void>;

/** Real time. */
export const realTime: Timer = milliseconds => new Promise(resolve => { setTimeout(resolve, milliseconds); });
