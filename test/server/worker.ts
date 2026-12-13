import { multiplayerServer } from "../../src/server/index.ts";
import type { RoomRules } from "../../src/room/rules.ts";

/** The tests' Worker's bindings: the server's two objects, and its vars. */
export interface TestEnv {
    readonly LOBBY: DurableObjectNamespace;
    readonly ROOM: DurableObjectNamespace;
    readonly IDENTITY: string;
    readonly ADMIN_EMAILS: string;
}

/** A game of the tests' own: two seats, a choice that is a word, and the players' messages passed on. */
const CARDS: RoomRules = { seats: 2, choice: said => typeof said === "string" && said !== "" ? said : null };
/** Another: four seats, so that a server playing two games keeps each one's rooms and lobby apart. */
const RACE: RoomRules = { seats: 4 };

const server = multiplayerServer<TestEnv>({
    games: { cards: { rules: CARDS }, race: { rules: RACE } },
    lobbies: env => env.LOBBY,
    rooms: env => env.ROOM,
    limits: { roomsPerHour: 3 },
    routes: (_request, _env, caller, path) => path[0] === "hello" ? Response.json({ hello: caller.name }) : null,
});

export class Lobby extends server.Lobby {}
export class Room extends server.Room {}

export default {
    async fetch(request: Request, env: TestEnv): Promise<Response> {
        return await server.fetch(request, env) ?? new Response("The game's page", { status: 200 });
    },
} satisfies ExportedHandler<TestEnv>;
