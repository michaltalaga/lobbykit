import { describe, expect, it } from "vitest";
import { ROOM_CLOSES } from "../../src/wire.ts";
import type { RoomRules } from "../../src/room/rules.ts";
import { MemoryRoom } from "../../src/testing/index.ts";

/** A game of the test's own: three seats, a choice that is a colour, and a phase of its own once all are Ready, where each seat says "go". */
const THREE_SEATS: RoomRules = {
    seats: 3,
    choice: said => typeof said === "string" && /^#[0-9a-f]{6}$/.test(said) ? said : null,
};

const ANNA = { email: "anna", name: "Anna" };
const BEN = { email: "ben", name: "Ben" };
const CAT = { email: "cat", name: "Cat" };
const DAN = { email: "dan", name: "Dan" };

async function aRoom(rules: RoomRules = THREE_SEATS, clock: () => number = () => 1000) {
    const room = new MemoryRoom(rules, clock, { times: { openFor: 60_000, abandonAfter: 600_000 } });
    await room.create(rules, "v1", ANNA);
    return room;
}

const lastRoom = (received: readonly unknown[]) => (received.filter(message => (message as { t: string }).t === "room").at(-1) as { room: { status: string; seats: ({ name: string; ready: boolean; choice: unknown } | null)[]; you: unknown } } | undefined)?.room;

describe("A room", () => {
    it("seats its creator first, then whoever joins in the order they come, and lets the rest watch", async () => {
        const room = await aRoom();
        const anna = await room.enter(ANNA, { build: "v1" });
        const ben = await room.enter(BEN, { build: "v1", join: true });
        const cat = await room.enter(CAT, { build: "v1", join: true });
        const dan = await room.enter(DAN, { build: "v1", join: true });
        const watcher = await room.enter(DAN, { build: "v1", watch: true });
        expect([anna.seat, ben.seat, cat.seat]).toEqual([0, 1, 2]);
        expect(dan.closed?.code).toBe(ROOM_CLOSES.full);
        expect(watcher.closed).toBeNull();
        expect(lastRoom(watcher.received)?.you).toEqual({ watching: true, admin: false });
        expect(lastRoom(anna.received)?.status).toBe("settingUp");
    });

    it("asks a table on another version to update, and takes nobody with no name", async () => {
        const room = await aRoom();
        const old = await room.enter(BEN, { build: "v0", join: true });
        const nameless = await room.enter({ email: "eve", name: "" }, { build: "v1", join: true });
        expect(old.closed?.code).toBe(ROOM_CLOSES.update);
        expect(old.received).toEqual([{ t: "update", build: "v1" }]);
        expect(nameless.closed?.code).toBe(ROOM_CLOSES.full);
    });

    it("keeps each seat's choice as the rules read it, and starts once every seat has chosen and is Ready", async () => {
        const room = await aRoom();
        const lines = [await room.enter(ANNA, { build: "v1" }), await room.enter(BEN, { build: "v1", join: true }), await room.enter(CAT, { build: "v1", join: true })];
        await lines[0]!.say({ t: "choose", choice: "red" });
        expect(room.room?.seats[0]?.choice).toBeNull();
        for (const [seat, line] of lines.entries()) await line.say({ t: "choose", choice: `#00000${seat}` });
        await lines[0]!.say({ t: "ready" });
        await lines[1]!.say({ t: "ready" });
        expect(room.room?.status).toBe("settingUp");
        await lines[2]!.say({ t: "ready" });
        expect(room.room?.status).toBe("playing");
        expect(lastRoom(lines[1]!.received)?.seats.map(seat => seat?.choice)).toEqual(["#000000", "#000001", "#000002"]);
    });

    it("frees the seat of a player who leaves before the game starts, and nobody else is Ready then", async () => {
        const room = await aRoom();
        const lines = [await room.enter(ANNA, { build: "v1" }), await room.enter(BEN, { build: "v1", join: true }), await room.enter(CAT, { build: "v1", join: true })];
        for (const line of lines) await line.say({ t: "choose", choice: "#abcdef" });
        await lines[0]!.say({ t: "ready" });
        await lines[1]!.say({ t: "leave" });
        expect(lines[1]!.closed?.code).toBe(ROOM_CLOSES.ended);
        expect(room.room?.status).toBe("open");
        expect(room.room?.seats.map(seat => seat?.ready ?? null)).toEqual([false, null, false]);
        const dan = await room.enter(DAN, { build: "v1", join: true });
        expect(dan.seat).toBe(1);
    });

    it("passes a player's messages to the others, or to one seat, on the lane they came on, and keeps none", async () => {
        const room = await aRoom();
        const lines = [await room.enter(ANNA, { build: "v1" }), await room.enter(BEN, { build: "v1", join: true }), await room.enter(CAT, { build: "v1", join: true })];
        await lines[0]!.say({ t: "relay", to: "others", m: { t: "move", x: 3 } }, "unreliable");
        await lines[2]!.say({ t: "relay", to: 1, m: { t: "hello" } });
        expect(lines[1]!.told("from")).toEqual([{ t: "from", seat: 0, m: { t: "move", x: 3 } }, { t: "from", seat: 2, m: { t: "hello" } }]);
        expect(lines[1]!.lanes.slice(-2)).toEqual(["unreliable", "reliable"]);
        expect(lines[2]!.told("from")).toEqual([{ t: "from", seat: 0, m: { t: "move", x: 3 } }]);
        expect(lines[0]!.told("from")).toEqual([]);
    });

    it("passes no messages on where the rules say so", async () => {
        const room = await aRoom({ ...THREE_SEATS, relay: false });
        const anna = await room.enter(ANNA, { build: "v1" });
        const ben = await room.enter(BEN, { build: "v1", join: true });
        await anna.say({ t: "relay", to: "others", m: { t: "move" } });
        expect(ben.told("from")).toEqual([]);
    });

    it("goes through the rules' phases before it starts, told the rules once all are Ready", async () => {
        const rules: RoomRules = {
            seats: 2,
            phases: ["counting"],
            notReady: { said: null },
            allReady: control => { for (const seat of [0, 1]) control.tell(seat, { t: "count" }); },
            heard: async (control, seat, said) => {
                if (said.t !== "go" || control.room.status !== "counting") return;
                const next = control.withSeat(seat, { said: "go" });
                if (next.seats.every(each => each?.said === "go")) await control.start(next);
                else await control.save(next);
            },
        };
        const room = await aRoom(rules);
        const anna = await room.enter(ANNA, { build: "v1" });
        const ben = await room.enter(BEN, { build: "v1", join: true });
        for (const line of [anna, ben]) {
            await line.say({ t: "choose", choice: 1 });
            await line.say({ t: "ready" });
        }
        expect(room.room?.status).toBe("counting");
        expect(ben.told("count")).toHaveLength(1);
        await anna.say({ t: "go" });
        expect(room.room?.status).toBe("counting");
        await ben.say({ t: "go" });
        expect(room.room?.status).toBe("playing");
    });

    it("lists itself in the lobby while it is open, set up and played, and no longer once it is over", async () => {
        const rules: RoomRules = { seats: 2, heard: async (control, _seat, said) => { if (said.t === "won") await control.finish(control.room); } };
        const room = await aRoom(rules);
        const anna = await room.enter(ANNA, { build: "v1" });
        const ben = await room.enter(BEN, { build: "v1", join: true });
        for (const line of [anna, ben]) {
            await line.say({ t: "choose", choice: 1 });
            await line.say({ t: "ready" });
        }
        expect(room.listings.at(-1)).toMatchObject({ status: "playing", players: [{ name: "Anna" }, { name: "Ben" }] });
        await anna.say({ t: "won" });
        expect(room.room?.status).toBe("over");
        expect(room.listings.at(-1)).toBeNull();
    });

    it("closes a game nobody started in time, and abandons one nobody plays on", async () => {
        let now = 1000;
        const waiting = await aRoom(THREE_SEATS, () => now);
        const anna = await waiting.enter(ANNA, { build: "v1" });
        expect(waiting.alarmAt).toBe(61_000);
        now = 61_000;
        await waiting.alarm();
        // A game never played is gone, not kept.
        expect(waiting.cleared).toBe(true);
        expect(anna.closed?.code).toBe(ROOM_CLOSES.ended);

        const rules: RoomRules = { seats: 2 };
        now = 0;
        const played = await aRoom(rules, () => now);
        const lines = [await played.enter(ANNA, { build: "v1" }), await played.enter(BEN, { build: "v1", join: true })];
        for (const line of lines) {
            await line.say({ t: "choose", choice: 1 });
            await line.say({ t: "ready" });
        }
        expect(played.alarmAt).toBe(600_000);
        now = 600_000;
        await played.alarm();
        expect(played.room?.status).toBe("abandoned");
    });

    it("gives a player's seat back to them where they come back, closing the connection they had", async () => {
        const room = await aRoom();
        const first = await room.enter(ANNA, { build: "v1" });
        const again = await room.enter(ANNA, { build: "v1" });
        expect(again.seat).toBe(0);
        expect(first.closed?.code).toBe(ROOM_CLOSES.elsewhere);
    });
});
