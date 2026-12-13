import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { mintTurnCredentials } from "../../src/server/turn.ts";
import { ROOM_CLOSES } from "../../src/wire.ts";

const worker = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;

function api(user: string, path: string, init: { readonly method?: string; readonly body?: unknown } = {}): Promise<Response> {
    return worker.fetch(new Request(`http://game${path}`, {
        method: init.method ?? "GET",
        headers: { "X-Dev-User": user, "Content-Type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }));
}

async function named(user: string, name = user): Promise<void> {
    expect((await api(user, "/api/me", { method: "PUT", body: { name } })).status).toBe(200);
}

async function created(user: string, body: Record<string, unknown> = { build: "v1" }): Promise<string> {
    const response = await api(user, "/api/games", { method: "POST", body });
    expect(response.status).toBe(200);
    return (await response.json<{ id: string }>()).id;
}

/** A WebSocket to the server: what it was sent, in order, and how it was closed. */
class Socket {
    readonly received: { readonly t: string; readonly [field: string]: unknown }[] = [];
    closed: { readonly code: number; readonly reason: string } | null = null;

    private constructor(private readonly socket: WebSocket) {
        socket.addEventListener("message", event => { this.received.push(JSON.parse(event.data as string) as Socket["received"][number]); });
        socket.addEventListener("close", event => { this.closed = { code: event.code, reason: event.reason }; });
        socket.accept();
    }

    static async open(user: string, path: string): Promise<Socket> {
        const response = await worker.fetch(new Request(`http://game${path}`, { headers: { Upgrade: "websocket", "X-Dev-User": user } }));
        if (response.webSocket === null) throw new Error(`No WebSocket for ${path}: ${response.status}`);
        return new Socket(response.webSocket);
    }

    send(message: unknown, times = 1): void {
        for (let each = 0; each < times; each++) this.socket.send(JSON.stringify(message));
    }

    /** Waits until `holds` does, or fails after a while. */
    async until(holds: () => boolean): Promise<void> {
        const by = Date.now() + 3_000;
        while (!holds()) {
            if (Date.now() > by) throw new Error(`It never came; the last: ${JSON.stringify(this.received.at(-1))}`);
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }

    lastRoom(): { readonly status: string; readonly seats: readonly ({ readonly name: string } | null)[] } | undefined {
        return this.received.filter(message => message.t === "room").at(-1)?.room as ReturnType<Socket["lastRoom"]>;
    }
}

describe("lobbykit's server", () => {
    it("says who you are, and keeps the name you play under", async () => {
        expect(await (await api("anna", "/api/me")).json()).toEqual({ email: "anna", name: null, admin: false });
        await named("anna", "  Anna  ");
        expect(await (await api("anna", "/api/me")).json()).toEqual({ email: "anna", name: "Anna", admin: false });
        expect((await api("nobody-named", "/api/games", { method: "POST", body: { build: "v1" } })).status).toBe(409);
    });

    it("creates a room with you in its first seat, a friend joins it, and their messages pass between them", async () => {
        await named("anna");
        await named("ben");
        const id = await created("anna");
        const anna = await Socket.open("anna", `/api/rooms/${id}?build=v1`);
        const ben = await Socket.open("ben", `/api/rooms/${id}?build=v1&join=1`);
        await anna.until(() => anna.lastRoom()?.seats[1]?.name === "ben");
        anna.send({ t: "relay", to: "others", m: { t: "card", value: 7 } });
        await ben.until(() => ben.received.some(message => message.t === "from"));
        expect(ben.received.find(message => message.t === "from")).toEqual({ t: "from", seat: 0, m: { t: "card", value: 7 } });
    });

    it("asks a table on another version to update", async () => {
        await named("anna");
        const id = await created("anna");
        const old = await Socket.open("anna", `/api/rooms/${id}?build=v0`);
        await old.until(() => old.closed !== null);
        expect(old.closed?.code).toBe(ROOM_CLOSES.update);
        expect(old.received).toEqual([{ t: "update", build: "v1" }]);
    });

    it("keeps each game's rooms and lobby apart, and plays no game it was not given", async () => {
        await named("anna");
        const race = await created("anna", { build: "v1", game: "race" });
        expect((await api("anna", "/api/games", { method: "POST", body: { build: "v1", game: "chess" } })).status).toBe(404);
        const cardsLobby = await Socket.open("anna", "/api/lobby");
        const raceLobby = await Socket.open("anna", "/api/lobby?game=race");
        await raceLobby.until(() => raceLobby.received.length > 0);
        await cardsLobby.until(() => cardsLobby.received.length > 0);
        const listed = (lobby: Socket) => (lobby.received.at(-1)?.games as { id: string }[]).map(game => game.id);
        expect(listed(raceLobby)).toContain(race);
        expect(listed(cardsLobby)).not.toContain(race);
        const room = await Socket.open("anna", `/api/rooms/${race}?build=v1`);
        await room.until(() => room.lastRoom() !== undefined);
        expect(room.lastRoom()?.seats).toHaveLength(4);
    });

    it("lets a player create only so many rooms an hour", async () => {
        await named("cat");
        for (let each = 0; each < 3; each++) await created("cat");
        expect((await api("cat", "/api/games", { method: "POST", body: { build: "v1" } })).status).toBe(429);
    });

    it("closes a connection that says too much at once", async () => {
        await named("dan");
        const id = await created("dan");
        const dan = await Socket.open("dan", `/api/rooms/${id}?build=v1`);
        await dan.until(() => dan.lastRoom() !== undefined);
        dan.send({ t: "relay", to: "others", m: { t: "spam" } }, 400);
        await dan.until(() => dan.closed !== null);
        expect(dan.closed?.code).toBe(ROOM_CLOSES.tooMany);
    });

    it("opens the admin's view to the admin alone, and the game's own routes beside its own", async () => {
        expect((await api("anna", "/api/admin/games")).status).toBe(403);
        const view = await (await api("admin", "/api/admin/games")).json<{ live: unknown[]; open: unknown[]; ended: unknown[] }>();
        expect(view.ended).toEqual([]);
        await named("anna", "Anna");
        expect(await (await api("anna", "/api/hello")).json()).toEqual({ hello: "Anna" });
        expect((await api("anna", "/api/nothing")).status).toBe(404);
        expect(await (await api("anna", "/")).text()).toBe("The game's page");
    });

    it("offers no TURN where the Worker holds no key", async () => {
        expect((await api("anna", "/api/turn")).status).toBe(404);
    });
});

describe("TURN credentials", () => {
    it("are minted by Cloudflare for the key, for as long as asked, its servers on port 53 left out", async () => {
        const asked: { url: string; init: RequestInit | undefined }[] = [];
        const fetcher = (async (url: string, init?: RequestInit) => {
            asked.push({ url, init });
            return Response.json({ iceServers: { urls: ["stun:stun.cloudflare.com:3478", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" } });
        }) as unknown as typeof fetch;
        const servers = await mintTurnCredentials({ keyId: "key-1", token: "secret" }, 3600, fetcher);
        expect(asked[0]?.url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key-1/credentials/generate-ice-servers");
        expect(JSON.parse(asked[0]?.init?.body as string)).toEqual({ ttl: 3600 });
        expect((asked[0]?.init?.headers as Record<string, string>).Authorization).toBe("Bearer secret");
        expect(servers).toEqual([{ urls: ["stun:stun.cloudflare.com:3478", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" }]);
    });
});
