import { Listeners } from "../listeners.ts";
import type { FromTheLobby, GameInTheLobby, Me, Unsubscribe } from "../wire.ts";
import type { ConnectionState } from "./Channel.ts";
import type { Connection } from "./Connection.ts";
import { OnlineProblem, type ServerClient } from "./ServerClient.ts";

/**
 * The lobby as a page follows it: who the server takes the player to be and the name they play under, and the games it lists — open,
 * being set up, being played — as they change. Nothing is sent to the lobby: rooms are created at the server, and joined at their rooms.
 */
export class Lobby<Game extends GameInTheLobby = GameInTheLobby> {
    private who: Me | null = null;
    private listed: readonly Game[] = [];
    private problemOf: string | null = null;
    private connection: Connection<FromTheLobby, never> | null = null;
    private readonly listeners = new Listeners();
    private changes = 0;

    constructor(private readonly server: ServerClient) {}

    /** Who the player is, once the server has said: null before, or where it could not be reached. */
    get me(): Me | null { return this.who; }

    /** The name the player plays under: the one the server knows them by — or, where it has not said, the one they typed here. */
    get name(): string | null { return this.who?.name ?? this.server.nameTyped; }

    /** The games listed, the newest first. */
    get games(): readonly Game[] { return this.listed; }

    /** The player's own game being played, which they can rejoin, or null. */
    get ownGameUnderWay(): Game | null {
        return this.listed.find(game => game.yourSeat !== null && game.status === "playing") ?? null;
    }

    /** Whether the player has to say who they are first — where nobody signs in, the name they play under is who they are — before the server is asked anything. */
    get asksWhoYouAre(): boolean { return this.server.asksWhoYouAre; }

    /** What went wrong the last time the server was asked something, or null. */
    get problem(): string | null { return this.problemOf; }

    get connectionState(): ConnectionState { return this.connection?.state ?? "connecting"; }

    get version(): number { return this.changes; }

    /** Asks the server who the player is, then follows the games it lists. Asked again after a problem, it tries again. */
    async start(): Promise<void> {
        this.problemOf = null;
        this.changed();
        if (this.server.asksWhoYouAre) return;
        try {
            this.who = await this.server.me();
        } catch (error) {
            this.problemOf = error instanceof OnlineProblem ? error.message : String(error);
            this.changed();
            return;
        }
        this.follow();
        this.changed();
    }

    /**
     * The name the player plays under, from now on. Where nobody signs in, it is also who they are: a name typed anew is another
     * player — the lobby is followed again as them.
     */
    async pickName(name: string): Promise<void> {
        if (this.server.namesItself) {
            this.stop();
            this.server.sayWhoYouAre(name);
        }
        try {
            this.who = await this.server.pickName(name);
            this.problemOf = null;
        } catch (error) {
            this.problemOf = error instanceof OnlineProblem ? error.message : String(error);
        }
        if (this.problemOf === null) this.follow();
        this.changed();
    }

    /** Creates a room with the player in its first seat, set up on the game's version `build`: its id — or null, and the problem said. */
    async createRoom(build: string): Promise<string | null> {
        try {
            return await this.server.createRoom(build);
        } catch (error) {
            this.problemOf = error instanceof OnlineProblem ? error.message : String(error);
            this.changed();
            return null;
        }
    }

    /** No longer follows the lobby. */
    stop(): void {
        this.connection?.close();
        this.connection = null;
    }

    subscribe(listener: () => void): Unsubscribe {
        return this.listeners.add(listener);
    }

    private follow(): void {
        if (this.connection !== null) return;
        this.connection = this.server.lobby(message => this.heard(message));
        this.connection.subscribe(() => this.changed());
        this.connection.open();
    }

    private heard(message: FromTheLobby): void {
        if (message.t !== "games") return;
        this.listed = message.games as readonly Game[];
        this.changed();
    }

    private changed(): void {
        this.changes++;
        this.listeners.tell();
    }
}
