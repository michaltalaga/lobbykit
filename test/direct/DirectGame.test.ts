import { describe, expect, it } from "vitest";
import { Room } from "../../src/client/Room.ts";
import { BrowserHost } from "../../src/direct/BrowserHost.ts";
import { DirectGames } from "../../src/direct/DirectGames.ts";
import { GuestLine } from "../../src/direct/GuestLine.ts";
import type { RoomRules } from "../../src/room/rules.ts";
import { idle, ManualTimer, MeetingPlace } from "../../src/testing/index.ts";
import { TextInMemory } from "../../src/texts.ts";
import type { GameMessage } from "../../src/wire.ts";

const CODE = "K7QM-2XP9";
const TWO_SEATS: RoomRules = { seats: 2 };

/** Lets every message on its way arrive, and every message that makes, until the browsers have nothing more to say. */
async function settle(): Promise<void> {
    for (let pass = 0; pass < 20; pass++) await idle();
}

/** Anna's browser, which hosts the game `CODE`, with her table in its room. */
function annaHosts(place: MeetingPlace, rules: RoomRules = TWO_SEATS) {
    const games = new DirectGames(new TextInMemory(), () => 0, "test.");
    const game = BrowserHost.newGame(rules, CODE, "Anna", "anna's key", "v1");
    games.keep(game);
    const host = new BrowserHost(game, place.network, games, rules, () => 0);
    const room = new Room(host.door, CODE);
    room.enter();
    host.start();
    return { host, room, games };
}

/** A friend's browser, which goes to the game `CODE` as `name`, on the version `build`. */
function aFriendJoins(place: MeetingPlace, name: string, build = "v1") {
    const room = new Room((heard, opened) => new GuestLine(CODE, { t: "hello", name, key: `${name}'s key`, build, join: true }, place.network, new ManualTimer().wait, heard, opened), CODE);
    room.enter();
    return room;
}

async function bothReady(...rooms: readonly Room[]): Promise<void> {
    for (const room of rooms) room.choose({ side: room.ownSeat });
    await settle();
    for (const room of rooms) room.ready();
    await settle();
}

describe("A direct game", () => {
    it("is found by its code, the friend in the second seat, and both tables see the same room", async () => {
        const place = new MeetingPlace();
        const anna = annaHosts(place);
        const ben = aFriendJoins(place, "Ben");
        await settle();
        expect(anna.room.ownSeat).toBe(0);
        expect(ben.ownSeat).toBe(1);
        expect(ben.view?.seats.map(seat => seat?.name)).toEqual(["Anna", "Ben"]);
        expect(anna.room.view?.seats.map(seat => seat?.name)).toEqual(["Anna", "Ben"]);
    });

    it("starts once both have chosen and are Ready, and its session passes the players' messages to each other on both lanes", async () => {
        const place = new MeetingPlace();
        place.unreliable = true;
        const anna = annaHosts(place);
        const ben = aFriendJoins(place, "Ben");
        await settle();
        await bothReady(anna.room, ben);
        expect(ben.view?.status).toBe("playing");
        const heardByBen: [GameMessage, unknown][] = [];
        const heardByAnna: [GameMessage, unknown][] = [];
        ben.session.transport.onMessage((message, from) => heardByBen.push([message, from]));
        anna.room.session.transport.onMessage((message, from) => heardByAnna.push([message, from]));
        expect(ben.session.transport.unreliable).toBe(true);
        expect(anna.room.session.transport.unreliable).toBe(true);
        anna.room.session.transport.send({ t: "at", x: 4 }, { lane: "unreliable" });
        ben.session.transport.send({ t: "fired" });
        await settle();
        expect(heardByBen).toEqual([[{ t: "at", x: 4 }, 0]]);
        expect(heardByAnna).toEqual([[{ t: "fired" }, 1]]);
        expect([anna.room.session.you, ben.session.you, ben.session.host]).toEqual([0, 1, 0]);
    });

    it("says what is said on the unreliable lane reliably where the browsers have no unreliable lane between them", async () => {
        const place = new MeetingPlace();
        place.unreliable = false;
        const anna = annaHosts(place);
        const ben = aFriendJoins(place, "Ben");
        await settle();
        await bothReady(anna.room, ben);
        const heard: GameMessage[] = [];
        ben.session.transport.onMessage(message => heard.push(message));
        expect(ben.session.transport.unreliable).toBe(false);
        anna.room.session.transport.send({ t: "at", x: 1 }, { lane: "unreliable" });
        await settle();
        expect(heard).toEqual([{ t: "at", x: 1 }]);
    });

    it("loses what is said on an unreliable lane that drops it, and nothing said reliably", async () => {
        const place = new MeetingPlace();
        place.unreliable = true;
        place.dropping = true;
        const anna = annaHosts(place);
        const ben = aFriendJoins(place, "Ben");
        await settle();
        await bothReady(anna.room, ben);
        const heard: GameMessage[] = [];
        ben.session.transport.onMessage(message => heard.push(message));
        anna.room.session.transport.send({ t: "at", x: 1 }, { lane: "unreliable" });
        anna.room.session.transport.send({ t: "scored" });
        await settle();
        expect(heard).toEqual([{ t: "scored" }]);
    });

    it("asks a friend on another version to update, and tells somebody else with the code that it is full", async () => {
        const place = new MeetingPlace();
        annaHosts(place);
        const old = aFriendJoins(place, "Ben", "v0");
        await settle();
        expect(old.updateTo).toBe("v1");
        const ben = aFriendJoins(place, "Ben");
        const cat = aFriendJoins(place, "Cat");
        await settle();
        expect(ben.ownSeat).toBe(1);
        expect(cat.isFull).toBe(true);
    });

    it("ends for the friend when its creator abandons it, and is forgotten by the creator's browser", async () => {
        const place = new MeetingPlace();
        const anna = annaHosts(place);
        const ben = aFriendJoins(place, "Ben");
        await settle();
        await bothReady(anna.room, ben);
        anna.room.leave();
        await settle();
        expect(ben.view?.status).toBe("abandoned");
        expect(ben.view?.endedBecause).toBe("Anna left the match");
        expect(anna.games.of("Anna")).toEqual([]);
    });
});
