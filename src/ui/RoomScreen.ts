import type { Room } from "../client/Room.ts";
import type { RoomView, SeatInTheRoom } from "../wire.ts";
import { element, Screen } from "./Screen.ts";
import { ROOM_SCREEN_TEXTS, type RoomScreenTexts } from "./texts.ts";

/**
 * `<lk-room>`: a room as a page shows it, from a `Room` (`room`): its seats — who sits in each, what they chose, whether they are Ready
 * or away —, Ready, Not ready yet and Leave for the player at their seat, and why the room cannot be entered, where it cannot. The game's
 * own picker goes in its `choice` slot (the room never reads a choice: the page calls `room.choose`), an invite in its `invite` slot
 * (an `<lk-invite>`, shown while a seat is free), and what the game shows of a seat's choice is `describeChoice` (none by default).
 *
 * Ready calls `room.ready()` — unless the page prevents `lk-ready`, to get Ready itself with what its rules carry; so too `lk-leave`,
 * before `room.leave()`. `canReady` says whether the player may get Ready yet (a choice taken, say).
 *
 * Parts: `seats`, `seat`, `button`, `problem`.
 */
export class RoomScreen extends Screen<RoomScreenTexts> {
    private roomOf: Room | null = null;
    /** What a seat's choice is called on the screen — or null: nothing is shown of it. */
    describeChoice: (choice: unknown) => string | null = () => null;
    /** Whether the player at their seat may get Ready now. */
    canReady: (view: RoomView) => boolean = () => true;

    constructor() {
        super(ROOM_SCREEN_TEXTS);
    }

    get room(): Room | null { return this.roomOf; }
    set room(room: Room | null) {
        this.roomOf = room;
        this.follow(room);
    }

    protected draw(): Node {
        const room = this.roomOf;
        const texts = this.texts;
        if (room === null) return element("div", { class: "lk" });
        if (room.updateTo !== null) {
            return element("div", { class: "lk" }, element("div", { class: "lk__row" },
                element("p", { class: "lk__problem", role: "alert", part: "problem" }, texts.update),
                element("button", { part: "button", onclick: () => location.reload() }, texts.reload),
            ));
        }
        if (room.problem !== null) return element("div", { class: "lk" }, element("p", { class: "lk__problem", role: "alert", part: "problem" }, room.problem));
        const view = room.view;
        if (view === null) return element("div", { class: "lk" }, element("p", { class: "lk__note", role: "status" }, texts.connecting));
        const own = room.ownSeat;
        const seat = own === null ? null : view.seats[own] ?? null;
        const ended = view.status === "over" ? texts.over : view.status === "abandoned" ? texts.abandoned(view.endedBecause) : null;
        const settingUp = view.status === "open" || view.status === "settingUp";
        return element("div", { class: "lk" },
            room.connectionState !== "open" && element("p", { class: "lk__note", role: "status" }, texts.connecting),
            ended !== null && element("p", { class: "lk__note", role: "status" }, ended),
            element("ul", { class: "lk__list", part: "seats" }, ...view.seats.map((each, index) => this.seat(each, index === own))),
            view.seats.includes(null) && settingUp && element("slot", { name: "invite" }),
            own !== null && settingUp && seat !== null && element("slot", { name: "choice" }),
            own === null && "watching" in view.you && element("p", { class: "lk__note" }, texts.watching),
            ended === null && element("div", { class: "lk__row" },
                own !== null && settingUp && seat !== null && (seat.ready
                    ? element("button", { class: "lk__quiet", part: "button", onclick: () => this.unready(room) }, texts.unready)
                    : element("button", { part: "button", disabled: !this.canReady(view), onclick: () => this.ready(room) }, texts.getReady)),
                own !== null && element("button", { class: "lk__quiet", part: "button", onclick: () => this.leave(room) }, texts.leave),
            ),
        );
    }

    private seat(seat: SeatInTheRoom | null, isOwn: boolean): Node {
        const texts = this.texts;
        if (seat === null) return element("li", { class: "lk__card", part: "seat" }, element("span", { class: "lk__note" }, texts.waitingForPlayer));
        const choice = seat.choice === null ? null : this.describeChoice(seat.choice);
        return element("li", { class: "lk__card", part: "seat" },
            element("span", {}, isOwn ? `${seat.name} (${texts.you})` : seat.name),
            choice !== null && element("span", {}, choice),
            !seat.connected && element("span", { class: "lk__mark" }, texts.away),
            element("span", { class: seat.ready ? "lk__mark lk__mark--ready" : "lk__mark" }, seat.ready ? texts.ready : seat.choice === null ? texts.choosing : texts.notReady),
        );
    }

    private ready(room: Room): void {
        if (this.tell("ready")) room.ready();
    }

    private unready(room: Room): void {
        if (this.tell("unready")) room.unready();
    }

    private leave(room: Room): void {
        if (this.tell("leave")) room.leave();
    }
}
