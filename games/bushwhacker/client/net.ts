/** The relay: who is on, joining, and telling the others about one's own plane. See docs/design/bushwhacker.md. */
import type { Vec3 } from "../../../src/contracts.ts";
import type { PlaneId, Pose } from "./flight.ts";
import type { Switches } from "./pilot.ts";

/** `?relay=http://localhost:8080` in the page's address uses another. */
const RELAY = new URLSearchParams(location.search).get("relay") ?? "https://bushwhacker.vdhsn.com";

/** Milliseconds: to give up joining, between states, and between repeats of the plane, as the relay drops who is silent for a minute. */
const PATIENCE = 10_000, STATE = 100, REPEAT = 20_000;

export interface Player {
  id: number;
  name: string;
  /** "" until they choose one. */
  plane: PlaneId | "";
  /** Metres; null until they fly. */
  distance: number | null;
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
  plane(id: PlaneId): void;
  /** Call as often as the plane moves: it sends ten times a second. */
  state(pose: Pose, set: Switches): void;
}

/** Joins under a name. Fails with a reason to show; `lost` is called with one if the connection ends later. */
export async function join(name: string, lost: (reason: string) => void): Promise<Link> {
  const connection = new RTCPeerConnection();
  const control = connection.createDataChannel("control");
  const states = connection.createDataChannel("state", { ordered: false, maxRetransmits: 0 });
  let reason = "The server closed the connection.";
  let end = (_: string): void => {};
  const welcome = new Promise<number>((resolve, reject) => {
    end = (why) => reject(new Error(why));
    control.onopen = () => control.send(JSON.stringify({ type: "join", name }));
    control.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "welcome") resolve(message.id);
      else if (message.type === "error") end((reason = `The server says: ${message.reason}.`));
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
      lost(why);
    };
    let sequence = 0, sent = 0;
    const packet = new DataView(new ArrayBuffer(23));
    return {
      id,
      plane(id) {
        plane = id;
        tell();
      },
      state({ position, state }, set) {
        const now = performance.now();
        if (now - sent < STATE || !plane || states.readyState !== "open") return;
        sent = now;
        packet.setUint16(0, sequence++, true);
        position.forEach((metres, i) => packet.setInt32(2 + 4 * i, Math.round(metres * 100), true));
        // A whole turn wraps around in 16 bits, as an angle does.
        [state.roll, state.pitch, state.yaw].forEach((angle, i) => packet.setInt16(14 + 2 * i, Math.round((angle / Math.PI) * 32768), true));
        packet.setUint16(20, Math.min(65535, Math.round(Math.hypot(...state.velocity) * 10)), true);
        const skis = plane === "lynx" || (!!state.p.physics.skiGear && state.skiLift <= 0.16);
        packet.setUint8(22, [set.nav, set.strobe, set.taxi, set.landing, state.gear > 0.5, skis, state.ramp > 0.5]
          .reduce((bits, on, i) => bits | (Number(on) << i), 0));
        states.send(packet);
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
