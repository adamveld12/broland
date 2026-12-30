/** The relay: who is on, joining, and telling the others about one's own plane. See docs/design/bushwhacker.md. */
import type { Vec3 } from "../../../src/contracts.ts";
import type { WeatherSettings } from "../../../src/weather/index.ts";
import type { Driven } from "../../../src/world/index.ts";
import type { PlaneId, Pose } from "./flight.ts";
import { local, Other, TICK } from "./others.ts";
import type { Switches } from "./pilot.ts";

/**
 * The relay marks the page that it serves itself, which then calls where it
 * came from. A copy served elsewhere calls the public one.
 * `?relay=http://localhost:8080` in the page's address uses another.
 */
const RELAY = new URLSearchParams(location.search).get("relay")
  ?? (document.querySelector('meta[name="relay"]') ? location.origin : "https://bushwhacker.vdhsn.com");

/** Milliseconds: to give up joining, and between repeats of the plane, as the relay drops who is silent for 30 s. */
const PATIENCE = 10_000, REPEAT = 10_000;
/** Bytes of a record from the relay: a player's id, then their state. */
const RECORD = 25;
/** Metres in a frame above which the plane was put elsewhere, and did not fly there. */
const JUMP = 100;

export interface Player {
  id: number;
  name: string;
  /** "" until they choose one. */
  plane: PlaneId | "";
  /** Metres; null until they fly. */
  distance: number | null;
}

/** The relay's clock, weather and planes: each clock was at `time` at the server's `at`, ms. */
interface World {
  type: "world";
  now: number;
  clock: { time: number; at: number; rate: number };
  weather: WeatherSettings & { time: number; at: number };
  disabled: PlaneId[];
}

/** How many players have joined, and the 10 closest to a place, without the one whose id is `except`. */
export async function whoIsOn([x, y, z]: Vec3, except = 0): Promise<{ players: number; nearest: Player[] }> {
  const reply = await fetch(`${RELAY}/lobby?${new URLSearchParams({ x: x.toFixed(), y: y.toFixed(), z: z.toFixed(), except: String(except) })}`, { signal: AbortSignal.timeout(5000) });
  if (!reply.ok) throw new Error(`The server answered ${reply.status}`);
  return reply.json();
}

/** A player's place on the server. */
export interface Link {
  readonly id: number;
  /** How many are on, the player included. */
  readonly players: number;
  /** The players near enough to be told of, by id. */
  readonly others: ReadonlyMap<number, Other>;
  /** The clock and weather that all who have joined share; null until the relay has told of them. */
  readonly sky: Driven | null;
  /** The planes that may not be chosen. Another set after each change. */
  readonly disabled: ReadonlySet<PlaneId>;
  plane(id: PlaneId): void;
  /** Call each frame that the plane is flown: it sends ten times a second. */
  state(pose: Pose, set: Switches): void;
}

/**
 * Joins under a name. Fails with a reason to show; `lost` is called with one if
 * the connection ends later, `changed` when the relay tells of its world.
 */
export async function join(name: string, lost: (reason: string) => void, changed: () => void): Promise<Link> {
  const connection = new RTCPeerConnection();
  const control = connection.createDataChannel("control");
  const states = connection.createDataChannel("state", { ordered: false, maxRetransmits: 0 });
  states.binaryType = "arraybuffer";
  const others = new Map<number, Other>();
  let players = 0;
  let disabled: ReadonlySet<PlaneId> = new Set();
  let sky: Driven | null = null;
  /** The server's ms less the page's. A message's delay only lessens it, so the greatest is the closest. */
  let ahead = -Infinity;
  const world = ({ now, clock, weather: { time, at, ...weather }, disabled: banned }: World): void => {
    ahead = Math.max(ahead, now - performance.now());
    const shown = { time: 0, weather, weatherTime: 0 };
    sky = () => {
      const server = performance.now() + ahead;
      shown.time = clock.time + ((server - clock.at) / 1000) * clock.rate;
      shown.weatherTime = time + ((server - at) / 1000) * (weather.paused ? 0 : weather.speed);
      return shown;
    };
    disabled = new Set(banned);
    changed();
  };
  states.onmessage = ({ data }) => {
    const records = new DataView(data as ArrayBuffer), now = performance.now();
    for (let at = 0; at + RECORD <= records.byteLength; at += RECORD) others.get(records.getUint16(at, true))?.receive(records, at + 2, now);
  };
  let reason = "The server closed the connection.";
  let end = (_: string): void => {};
  const welcome = new Promise<number>((resolve, reject) => {
    end = (why) => reject(new Error(why));
    control.onopen = () => control.send(JSON.stringify({ type: "join", name }));
    control.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "welcome") {
        players = message.players;
        resolve(message.id);
      } else if (message.type === "error") end((reason = `The server says: ${message.reason}.`));
      else if (message.type === "count") players = message.players;
      else if (message.type === "world") world(message);
      else if (message.type === "leave") for (const id of message.ids) others.delete(id);
      else if (message.type === "enter") {
        for (const { id, name, plane } of message.players) {
          const other = others.get(id);
          if (other) Object.assign(other, { name, plane });
          else others.set(id, new Other(name, plane));
        }
      }
    };
    control.onclose = () => end(reason);
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "failed") end("The connection was lost.");
    };
  });
  const timer = setTimeout(() => end("No connection. This network may block UDP."), PATIENCE);
  try {
    // Listened to from the start, as it can fail before the offer is answered.
    const [id] = await Promise.all([welcome, offer(connection)]);
    let plane: PlaneId | null = null;
    const tell = (): void => {
      if (plane && control.readyState === "open") control.send(JSON.stringify({ type: "plane", plane }));
    };
    const repeat = setInterval(tell, REPEAT);
    end = (why) => {
      end = () => {};
      clearInterval(repeat);
      connection.close();
      others.clear();
      lost(why);
    };
    const packet = new DataView(new ArrayBuffer(23));
    /** The last tick sent, and where the plane was in the frame before, and when. */
    let sent = 0, before = 0;
    const was: [number, number, number] = [0, 0, 0], at: [number, number, number] = [0, 0, 0];
    return {
      id,
      get players() {
        return players;
      },
      others,
      get sky() {
        return sky;
      },
      get disabled() {
        return disabled;
      },
      plane(id) {
        plane = id;
        tell();
      },
      state({ position, forward, right, up, state }, set) {
        const now = performance.now();
        const tick = Math.floor(now / TICK);
        if (tick !== sent && plane && states.readyState === "open") {
          sent = tick;
          // Where the plane was at the tick itself, between this frame and the one before:
          // the sequence is then the time of the state, to 0.1 s.
          const jumped = Math.hypot(position[0] - was[0], position[1] - was[1], position[2] - was[2]) > JUMP;
          const share = jumped || now === before ? 1 : Math.max(0, Math.min(1, (tick * TICK - before) / (now - before)));
          for (let i = 0; i < 3; i++) at[i] = was[i] + (position[i] - was[i]) * share;
          // The kit's angles are against its flat frame, where the flight began: these are against the ground below.
          const [east, north, above] = local(at);
          const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          const roll = Math.atan2(-dot(right, above), dot(up, above));
          const pitch = Math.asin(Math.max(-1, Math.min(1, dot(forward, above))));
          const yaw = Math.atan2(dot(forward, east), dot(forward, north));
          packet.setUint16(0, tick & 0xffff, true);
          at.forEach((metres, i) => packet.setInt32(2 + 4 * i, Math.round(metres * 100), true));
          // A whole turn wraps around in 16 bits, as an angle does.
          [roll, pitch, yaw].forEach((angle, i) => packet.setInt16(14 + 2 * i, Math.round((angle / Math.PI) * 32768), true));
          packet.setUint16(20, Math.min(65535, Math.round(Math.hypot(...state.velocity) * 10)), true);
          const skis = plane === "lynx" || (!!state.p.physics.skiGear && state.skiLift <= 0.16);
          packet.setUint8(22, [set.nav, set.strobe, set.taxi, set.landing, state.gear > 0.5, skis, state.ramp > 0.5]
            .reduce((bits, on, i) => bits | (Number(on) << i), 0));
          states.send(packet);
        }
        before = now;
        for (let i = 0; i < 3; i++) was[i] = position[i];
      },
    };
  } catch (error) {
    connection.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Offers the connection to the relay and takes its answer. */
async function offer(connection: RTCPeerConnection): Promise<void> {
  await connection.setLocalDescription(await connection.createOffer());
  // The relay takes one complete offer, not candidates as they are found.
  while (connection.iceGatheringState !== "complete") await new Promise((done) => connection.addEventListener("icegatheringstatechange", done, { once: true }));
  const reply = await fetch(`${RELAY}/offer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(connection.localDescription) });
  if (!reply.ok) throw new Error(`The server says: ${(await reply.text()).trim()}.`);
  await connection.setRemoteDescription(await reply.json());
}
