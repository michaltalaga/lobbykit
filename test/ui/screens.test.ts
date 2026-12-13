// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { Lobby } from "../../src/client/Lobby.ts";
import { Room } from "../../src/client/Room.ts";
import { ServerClient } from "../../src/client/ServerClient.ts";
import { Nearby } from "../../src/direct/Nearby.ts";
import { fakeSockets, idle, ManualTimer, MeetingPlace } from "../../src/testing/index.ts";
import { defineScreens, type EnterDetail, type InviteScreen, type LobbyScreen, type RoomScreen } from "../../src/ui/index.ts";
import type { GameInTheLobby, RoomView } from "../../src/wire.ts";

beforeAll(() => defineScreens());

/** Lets the screen draw what changed (it draws at the next microtask), and what was awaited come. */
const drawn = () => new Promise(resolve => setTimeout(resolve, 0));

/** A server the test answers: who the player is, and the lobby's socket. */
function aServer(name: string | null) {
    const { sockets, made } = fakeSockets();
    const fetched: { url: string; init: RequestInit | undefined }[] = [];
    const server = new ServerClient({
        origin: "http://game",
        fetch: async (url, init) => {
            fetched.push({ url: String(url), init });
            if (String(url).endsWith("/api/games")) return Response.json({ id: "room-9" });
            return Response.json({ email: "anna", name, admin: false });
        },
        sockets,
        timer: new ManualTimer().wait,
        identity: { current: name, take: () => {} },
    });
    return { server, made, fetched };
}

const buttons = (screen: Element) => [...screen.shadowRoot!.querySelectorAll("button")];
const buttonNamed = (screen: Element, text: string) => buttons(screen).find(button => button.textContent === text);
const text = (screen: Element) => screen.shadowRoot!.textContent ?? "";

describe("The lobby screen", () => {
    it("asks for the name the player plays under first", async () => {
        const { server } = aServer(null);
        const lobby = new Lobby<GameInTheLobby>(server);
        const screen = document.createElement("lk-lobby") as LobbyScreen;
        screen.lobby = lobby;
        document.body.append(screen);
        await lobby.start();
        await drawn();
        expect(screen.shadowRoot!.querySelector("input")?.getAttribute("aria-label")).toBe("What name do you play under?");
        screen.remove();
    });

    it("lists the games to join or to watch, in words of the page's own, and tells the page which room to go into", async () => {
        const { server, made } = aServer("Anna");
        const lobby = new Lobby<GameInTheLobby>(server);
        const screen = document.createElement("lk-lobby") as LobbyScreen;
        screen.lobby = lobby;
        screen.texts = { join: host => `Dołącz do gry ${host}`, watch: players => `Oglądaj: ${players.join(" — ")}` };
        document.body.append(screen);
        await lobby.start();
        made[0]!.opened();
        made[0]!.told({ t: "games", games: [
            { id: "a", status: "open", players: ["Ben", null], createdAt: 0, startedAt: null, yourSeat: null },
            { id: "b", status: "playing", players: ["Cat", "Dan"], createdAt: 0, startedAt: 1, yourSeat: null },
        ] });
        await drawn();
        const entered: EnterDetail[] = [];
        screen.addEventListener("lk-enter", event => entered.push((event as CustomEvent<EnterDetail>).detail));
        buttonNamed(screen, "Dołącz do gry Ben")?.click();
        buttonNamed(screen, "Oglądaj: Cat — Dan")?.click();
        expect(entered).toEqual([{ id: "a", entering: "join" }, { id: "b", entering: "watch" }]);
        screen.remove();
    });

    it("creates a game on the page's version, and goes into it at its own seat", async () => {
        const { server, made, fetched } = aServer("Anna");
        const lobby = new Lobby<GameInTheLobby>(server);
        const screen = document.createElement("lk-lobby") as LobbyScreen;
        screen.lobby = lobby;
        screen.build = "v7";
        document.body.append(screen);
        await lobby.start();
        made[0]!.opened();
        await drawn();
        const entered: EnterDetail[] = [];
        screen.addEventListener("lk-enter", event => entered.push((event as CustomEvent<EnterDetail>).detail));
        buttonNamed(screen, "Create a game")?.click();
        await drawn();
        expect(JSON.parse(fetched.at(-1)?.init?.body as string)).toEqual({ build: "v7" });
        expect(entered).toEqual([{ id: "room-9", entering: "seat" }]);
        screen.remove();
    });

    it("sets what a player typed as text, never as markup", async () => {
        const { server, made } = aServer("Anna");
        const lobby = new Lobby<GameInTheLobby>(server);
        const screen = document.createElement("lk-lobby") as LobbyScreen;
        screen.lobby = lobby;
        document.body.append(screen);
        await lobby.start();
        made[0]!.opened();
        made[0]!.told({ t: "games", games: [{ id: "a", status: "open", players: ["<img src=x onerror=alert(1)>", null], createdAt: 0, startedAt: null, yourSeat: null }] });
        await drawn();
        expect(screen.shadowRoot!.querySelector("img")).toBeNull();
        expect(text(screen)).toContain("<img src=x onerror=alert(1)>");
        screen.remove();
    });
});

describe("The room screen", () => {
    function aRoom() {
        const { sockets, made } = fakeSockets();
        const server = new ServerClient({ origin: "http://game", fetch: async () => Response.json({}), sockets, timer: new ManualTimer().wait, identity: { current: "anna", take: () => {} } });
        const room = new Room((heard, opened) => server.room("room-1", "seat", "v1", heard, opened), "room-1");
        room.enter();
        made[0]!.opened();
        return { room, socket: made[0]! };
    }

    const view = (seats: RoomView["seats"], you: RoomView["you"] = { seat: 0 }): RoomView => ({ id: "room-1", status: seats.includes(null) ? "open" : "settingUp", build: "v1", seats, you, endedBecause: null });

    it("shows the seats — whose, what they chose as the page words it, Ready or not — and gets the player Ready", async () => {
        const { room, socket } = aRoom();
        const screen = document.createElement("lk-room") as RoomScreen;
        screen.room = room;
        screen.describeChoice = choice => `Colour ${String(choice)}`;
        document.body.append(screen);
        socket.told({ t: "room", room: view([{ name: "Anna", choice: "red", ready: false, connected: true }, { name: "Ben", choice: null, ready: false, connected: false }]) });
        await drawn();
        const seats = [...screen.shadowRoot!.querySelectorAll("[part=seat]")].map(seat => seat.textContent);
        expect(seats).toEqual(["Anna (you)Colour redNot ready", "BenAwayChoosing"]);
        buttonNamed(screen, "Ready")?.click();
        expect(socket.sent.at(-1)).toEqual({ t: "ready" });
        screen.remove();
    });

    it("leaves Ready to the page where it prevents it, to get Ready with what its rules carry", async () => {
        const { room, socket } = aRoom();
        const screen = document.createElement("lk-room") as RoomScreen;
        screen.room = room;
        document.body.append(screen);
        socket.told({ t: "room", room: view([{ name: "Anna", choice: "red", ready: false, connected: true }, { name: "Ben", choice: "blue", ready: false, connected: true }]) });
        await drawn();
        screen.addEventListener("lk-ready", event => {
            event.preventDefault();
            room.ready({ hash: "abc" });
        });
        buttonNamed(screen, "Ready")?.click();
        expect(socket.sent.filter(message => (message as { t: string }).t === "ready")).toEqual([{ t: "ready", hash: "abc" }]);
        screen.remove();
    });

    it("tells somebody watching that they watch, and offers them no Ready", async () => {
        const { room, socket } = aRoom();
        const screen = document.createElement("lk-room") as RoomScreen;
        screen.room = room;
        document.body.append(screen);
        socket.told({ t: "room", room: view([{ name: "Anna", choice: null, ready: false, connected: true }, { name: "Ben", choice: null, ready: false, connected: true }], { watching: true, admin: false }) });
        await drawn();
        expect(text(screen)).toContain("You are watching.");
        expect(buttonNamed(screen, "Ready")).toBeUndefined();
        screen.remove();
    });
});

describe("The invite screen", () => {
    it("shows a game's code and link to the one who invites", async () => {
        const screen = document.createElement("lk-invite") as InviteScreen;
        screen.code = "K7QM-2XP9";
        screen.link = "https://game.example/#direct/K7QM-2XP9";
        document.body.append(screen);
        await drawn();
        expect(screen.shadowRoot!.querySelector("[part=code]")?.textContent).toBe("K7QM-2XP9");
        expect(screen.shadowRoot!.querySelector("a")?.getAttribute("href")).toBe("https://game.example/#direct/K7QM-2XP9");
        screen.remove();
    });

    it("reads the code a friend types, whatever its case and spaces, and says when it is none", async () => {
        const screen = document.createElement("lk-invite") as InviteScreen;
        document.body.append(screen);
        await drawn();
        const codes: string[] = [];
        screen.addEventListener("lk-join-code", event => codes.push((event as CustomEvent<{ code: string }>).detail.code));
        const form = screen.shadowRoot!.querySelector("form")!;
        screen.shadowRoot!.querySelector("input")!.value = "k7qm 2xp9";
        form.requestSubmit();
        await drawn();
        screen.shadowRoot!.querySelector("input")!.value = "nope";
        screen.shadowRoot!.querySelector("form")!.requestSubmit();
        await drawn();
        expect(codes).toEqual(["K7QM-2XP9"]);
        expect(screen.shadowRoot!.querySelector("[role=alert]")?.textContent).toBe("That is not a game's code.");
        screen.remove();
    });

    it("lists the games on the player's network, and joins one with a click as though its code were typed", async () => {
        const place = new MeetingPlace();
        const anna = new Nearby(place.network, async () => ["203.0.113.7"]);
        const ben = new Nearby(place.network, async () => ["203.0.113.7"]);
        const screen = document.createElement("lk-invite") as InviteScreen;
        screen.nearby = ben;
        document.body.append(screen);
        ben.start();
        await drawn();
        expect(text(screen)).toContain("Looking for games on your network…");
        anna.start();
        anna.announce({ code: "K7QM-2XP9", host: "Anna" });
        for (let pass = 0; pass < 20; pass++) await idle();
        await drawn();
        expect([...screen.shadowRoot!.querySelectorAll("[part=nearby-game]")].map(game => game.textContent)).toEqual(["Anna's gameK7QM-2XP9Join the game"]);
        const codes: string[] = [];
        screen.addEventListener("lk-join-code", event => codes.push((event as CustomEvent<{ code: string }>).detail.code));
        screen.shadowRoot!.querySelector<HTMLButtonElement>("[part=nearby-game] button")!.click();
        expect(codes).toEqual(["K7QM-2XP9"]);
        expect(screen.shadowRoot!.querySelector("form")).not.toBeNull();
        screen.remove();
    });

    it("lists nothing nearby where no game can be found from here, and keeps asking for a code", async () => {
        const ben = new Nearby(new MeetingPlace().network, async () => []);
        const screen = document.createElement("lk-invite") as InviteScreen;
        screen.nearby = ben;
        document.body.append(screen);
        ben.start();
        await drawn();
        await drawn();
        expect(text(screen)).not.toContain("network");
        expect(screen.shadowRoot!.querySelector("input")).not.toBeNull();
        screen.remove();
    });
});
