/**
 * The screen before a flight, over the whole view: first a name and who is on,
 * then the plane, its landing gear and the airfield, and alone the weather.
 */
import type { Vec3 } from "../../../src/contracts.ts";
import { button, card, element, table } from "../../../src/shell/dom.ts";
import { choiceRow, selectRow, textRow } from "../../../src/studio/controls.ts";
import type { Driven, Sky } from "../../../src/world/index.ts";
import type { Airfield } from "./airfields-shared.ts";
import type { Gear, PlaneId } from "./flight.ts";
import { describe, GEARS, suits } from "./hud.ts";
import { join, whoIsOn, type Link, type Player } from "./net.ts";
import { SKIES } from "./skies.ts";
import { turntable } from "./turntable.ts";

type Aircraft = "bush" | Exclude<PlaneId, Gear>;

const AIRCRAFT: readonly { id: Aircraft; name: string; title: string }[] = [
  { id: "bush", name: "Bush plane", title: "Two seats, one propeller: for short strips, snow and water." },
  { id: "veyra", name: "Veyra S2", title: "Twin jet: long runways only." },
  { id: "torren", name: "Torren T4", title: "Four-engine transport: long runways only." },
  { id: "torrenpolar", name: "Torren T4 Polar", title: "Four-engine transport with skis over its wheels: the long snow field, or long runways." },
];

/** Where the browser keeps the player's name, and the most letters the relay takes. */
const NAME = "bushwhacker-name", LETTERS = 24;
/** Milliseconds between looks at who is on. */
const LOOK = 3000;

const planeName = (id: PlaneId | ""): string => {
  const gear = GEARS.find((g) => g.id === id);
  return gear ? `Bush plane, ${gear.name.toLowerCase()}` : AIRCRAFT.find((a) => a.id === id)?.name ?? "–";
};
const away = (metres: number | null): string => (metres === null ? "Choosing" : `${(metres / 1000).toFixed(1)} km`);

/** Whether a flight may start there: on skis only from snow and ice, and the Polar on its wheels only off snow. */
function starts(plane: PlaneId, skis: boolean, field: Airfield): boolean {
  if (!suits(plane, field)) return false;
  return skis ? field.surface === "snow" || field.surface === "ice" : plane !== "torrenpolar" || field.surface !== "snow";
}

export function lobby(ui: HTMLElement, airfields: readonly Airfield[], on: {
  choose(plane: PlaneId, field: Airfield, air: boolean): void;
  /** The sky to show: the relay's for all who have joined, a solo flight's choice, or null for the world's own. */
  sky(sky: Sky | Driven | null): void;
  fly(): void;
  restore(): void;
  /** The connection ended. */
  lost(reason: string): void;
  /** Where an airfield is, in surface axes. */
  place(field: Airfield): Vec3;
}) {
  const root = element(ui, "div", "lobby");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Bush Whacker");
  const title = card(root, "title").body;
  element(title, "h1", "", "Bush Whacker");
  element(title, "p", "", "a Broland Tech Demo");
  const left = element(root, "div", "column"), right = element(root, "div", "column");

  // Joining
  const entry = card(left, "entry").body;
  const form = element(entry, "form");
  const name = textRow(form, "Your name", () => {}).row.querySelector("input")!;
  name.maxLength = LETTERS;
  name.value = localStorage.getItem(NAME) ?? "";
  const enter = button(form, "Join", () => {}, "h-button primary");
  enter.type = "submit";
  const solo = button(form, "Fly alone", () => stage(true));
  const trouble = element(entry, "p");
  trouble.setAttribute("role", "status");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });

  // Who is on
  const players = card(left, "players", " ");
  const count = players.root.querySelector("header")!;
  const list = table(players.body, "Closest players", [{ name: "Name" }, { name: "Plane" }, { name: "Distance", num: true }]);
  const nobody = element(players.body, "p");

  // The plane
  const { root: hangar, body } = card(right, "hangar", "Your plane");
  let aircraft: Aircraft = "bush", gear: Gear = "kestrel", skis = true, air = false, field = airfields[0];
  const plane = (): PlaneId => (aircraft === "bush" ? gear : aircraft);
  const onSkis = (): boolean => plane() === "lynx" || (aircraft === "torrenpolar" && skis);
  const allowed = (f: Airfield): boolean => starts(plane(), onSkis(), f);
  const planes = selectRow(body, "Aircraft", AIRCRAFT.map((a) => [a.id, a.name] as const), (id) => {
    aircraft = id as Aircraft;
    pick();
  });
  planes.set(aircraft);
  const canvas = element(body, "canvas");
  canvas.setAttribute("aria-hidden", "true");
  const stand = turntable(canvas);
  const about = element(body, "p");
  const gears = choiceRow<Gear>(body, "Landing gear", GEARS, (id) => {
    gear = id;
    pick();
  });
  gears.set(gear);
  const polar = choiceRow<"skis" | "wheels">(body, "Landing gear", [{ id: "skis", name: "Skis" }, { id: "wheels", name: "Wheels" }], (id) => {
    skis = id === "skis";
    pick();
  });
  polar.set("skis");
  const fields = selectRow(body, "Airfield", airfields.map((f) => [f.name, describe(f)] as const), (chosen) => {
    field = airfields.find((f) => f.name === chosen)!;
    on.choose(plane(), field, air);
    void look();
  });
  const options = fields.row.querySelectorAll("option");
  const rule = element(body, "p");
  const from = choiceRow<"ground" | "air">(body, "Start", [{ id: "ground", name: "On the runway" }, { id: "air", name: "In the air" }], (id) => {
    air = id === "air";
    on.choose(plane(), field, air);
  });
  from.set("ground");
  /** Whether the server allows the plane no longer, and so an aircraft none of whose planes it allows. */
  const banned = (id: PlaneId): boolean => link?.disabled.has(id) ?? false;
  const grounded = (id: Aircraft): boolean => (id === "bush" ? GEARS.every((g) => banned(g.id)) : banned(id));
  let sky = SKIES[0];
  const weather = selectRow(body, "Weather", SKIES.map(({ name }) => [name, name] as const), (name) => {
    sky = SKIES.find((s) => s.name === name)!;
    on.sky(sky.sky);
  });
  weather.set(sky.name);
  const skies = weather.row.querySelector("select")!;
  const note = element(body, "p");
  note.setAttribute("role", "status");
  const actions = element(body, "div", "actions");
  const go = button(actions, "Fly", () => {
    root.hidden = true;
    stand.run(false);
    on.fly();
  }, "h-button primary");
  const restore = button(actions, "Restore airfields", on.restore);
  restore.title = "Loads the game's world again, undoing your edits";
  go.disabled = restore.disabled = skies.disabled = true;
  /** Whether the world is in. */
  let loaded = false;

  /** Shows the chosen plane and the airfields it may start from. */
  function fill(): void {
    gears.row.hidden = aircraft !== "bush";
    polar.row.hidden = aircraft !== "torrenpolar";
    const kind = AIRCRAFT.find((a) => a.id === aircraft)!;
    about.textContent = kind.title;
    airfields.forEach((f, i) => (options[i].disabled = !allowed(f)));
    rule.textContent = banned(plane()) ? "The server allows no plane just now." : onSkis() ? "Skis start from snow and ice only." : plane() === "osprey" ? "Floats start from water only."
      : aircraft === "bush" ? "Wheels cannot start from water." : "It needs a long runway on land.";
    fields.set(field.name);
    stand.show(plane(), onSkis());
    planes.row.querySelectorAll("option").forEach((option, i) => (option.disabled = grounded(AIRCRAFT[i].id)));
    gears.row.querySelectorAll("input").forEach((input, i) => (input.disabled = banned(GEARS[i].id)));
    go.disabled = !loaded || banned(plane());
    if (!banned(plane())) link?.plane(plane());
  }

  /** Takes another plane if the one chosen may not be flown. */
  function allow(): void {
    if (!banned(plane())) return fill();
    const other = GEARS.find((g) => !banned(g.id));
    if (aircraft === "bush" && other) gear = other.id;
    else {
      aircraft = AIRCRAFT.find((a) => !grounded(a.id))?.id ?? aircraft;
      if (aircraft === "bush") gear = other!.id;
    }
    if (banned(plane())) return fill();
    planes.set(aircraft);
    gears.set(gear);
    pick();
  }

  /** After a change of plane or gear. */
  function pick(): void {
    // Tires start off the snow, unless told otherwise.
    const likes = (f: Airfield): boolean => allowed(f) && (plane() !== "kestrel" || f.surface !== "snow");
    if (!likes(field)) field = airfields.find(likes)!;
    fill();
    on.choose(plane(), field, air);
    void look();
  }

  let link: Link | null = null;
  /** Whether the relay answers, and whether a join is under way. */
  let online = false, joining = false;

  /** The first step, or the second. */
  function stage(ready: boolean): void {
    root.classList.toggle("choosing", ready);
    entry.parentElement!.hidden = ready;
    hangar.hidden = !ready;
    weather.row.hidden = link !== null;
    if (ready) {
      on.sky(link ? link.sky : sky.sky);
      allow();
    }
    stand.run(ready && !root.hidden);
    update();
    focus();
  }

  /** Puts the cursor in the name, once the loading screen is gone: nothing under it can take focus. */
  function focus(): void {
    if (document.querySelector("#loading")) window.setTimeout(focus, 200);
    else if (!root.hidden && hangar.hidden) name.focus();
  }

  function update(): void {
    enter.disabled = !online || joining;
    enter.textContent = joining ? "Joining…" : "Join";
    solo.disabled = joining;
  }

  async function submit(): Promise<void> {
    const chosen = name.value.trim();
    if (enter.disabled) return;
    if (!chosen) {
      trouble.textContent = "Enter a name first.";
      return;
    }
    joining = true;
    trouble.textContent = "";
    update();
    try {
      link = await join(chosen, (reason) => {
        link = null;
        trouble.textContent = reason;
        on.sky(sky.sky);
        on.lost(reason);
        if (!root.hidden) stage(false);
      }, () => {
        // A change in flight leaves the plane in the air alone: the lobby looks when it opens.
        if (!link) return;
        on.sky(link.sky);
        if (!root.hidden) allow();
      });
      localStorage.setItem(NAME, chosen);
      stage(true);
    } catch (error) {
      trouble.textContent = (error as Error).message;
    }
    joining = false;
    update();
    void look();
  }

  /** Counts the looks, so that a late answer is not shown over a newer one. */
  let looks = 0, timer = 0;
  async function look(): Promise<void> {
    const turn = ++looks;
    clearTimeout(timer);
    if (root.hidden) return;
    const news = await whoIsOn(on.place(field), link?.id).catch(() => null);
    if (turn !== looks) return;
    show(news);
    timer = window.setTimeout(look, LOOK);
  }

  function show(news: { players: number; nearest: Player[] } | null): void {
    online = news !== null;
    // One more for the player, whom the relay does not count before they join.
    const total = news ? news.players + Number(!link) : 0;
    count.textContent = news ? `${total} player${total === 1 ? "" : "s"} online` : "Server offline";
    list((news?.nearest ?? []).map((p) => [p.name, planeName(p.plane), away(p.distance)]));
    nobody.textContent = !news ? "The multiplayer server does not answer. You can fly alone." : news.nearest.length ? `Distances are from ${field.name}.` : "Nobody else is here yet.";
    update();
  }

  count.textContent = "Looking for the server…";
  stage(false);
  fill();
  void look();

  return {
    root,
    /** The place on the server, or null when flying alone. */
    get link() {
      return link;
    },
    say: (text: string): void => void (note.textContent = text),
    /** After a change of gear on an airfield. */
    show(id: Gear, at: Airfield): void {
      gear = id;
      field = at;
      gears.set(id);
      fill();
    },
    /** Once the world is loaded. */
    ready(): void {
      note.textContent = "";
      loaded = true;
      restore.disabled = skies.disabled = false;
      pick();
      allow();
    },
    /** Again, from a flight. */
    open(): void {
      root.hidden = false;
      stage(link !== null);
      void look();
    },
  };
}
