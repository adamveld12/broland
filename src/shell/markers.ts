import type { Body } from "../bodies/body.ts";
import { AU, SUN, type Quat, type Vec3, type ViewState } from "../contracts";
import { element } from "./dom";
import { UI_SCALE_EVENT } from "./video";

/** As .pin-label in style.css. All lengths here are before the interface's zoom. */
const LABEL_WIDTH = 120;
const LABEL_HEIGHT = 48;
/** Height at the bottom that the time buttons cover. */
const BAR = 92;
/** How far edge arrows stay inside the window; the bottom clears the time buttons. */
const EDGE = 28;
const EDGE_BOTTOM = BAR + 24;

export interface ScreenPoint {
  x: number;
  y: number;
  onScreen: boolean;
  /** Screen angle of the arrow when off screen: 0 is right, PI / 2 is down. */
  angle: number;
}

/** Projects a camera-to-target offset in surface axes to CSS pixels, or to the screen edge. */
export function project(
  out: ScreenPoint,
  vx: number,
  vy: number,
  vz: number,
  orientation: Quat,
  fovY: number,
  width: number,
  height: number,
  /** Width covered at the right, which markers stay out of. */
  inset: number,
): ScreenPoint {
  const qx = orientation[0];
  const qy = orientation[1];
  const qz = orientation[2];
  const qw = orientation[3];
  // Rotate by the conjugate, taking surface axes into camera space.
  const tx = 2 * (qz * vy - qy * vz);
  const ty = 2 * (qx * vz - qz * vx);
  const tz = 2 * (qy * vx - qx * vy);
  const x = vx + qw * tx + qz * ty - qy * tz;
  const y = vy + qw * ty + qx * tz - qz * tx;
  const z = vz + qw * tz + qy * tx - qx * ty;

  if (z < 0) {
    // Pixels per unit of x/-z, the same on both axes.
    const focal = height / 2 / Math.tan(fovY / 2);
    out.x = width / 2 + (x / -z) * focal;
    out.y = height / 2 - (y / -z) * focal;
    out.onScreen = out.x >= 0 && out.x <= width - inset && out.y >= 0 && out.y <= height;
    if (out.onScreen) return out;
  }
  out.onScreen = false;
  // The sideways part of the direction is the shortest turn. Dead astern, any way will do.
  const behind = Math.hypot(x, y) <= 1e-9 * Math.abs(z);
  const dx = behind ? 0 : x;
  const dy = behind ? 1 : -y;
  out.angle = Math.atan2(dy, dx);
  const reachX = dx === 0 ? Infinity : (width / 2 - EDGE - (dx > 0 ? inset : 0)) / Math.abs(dx);
  const reachY = dy === 0 ? Infinity : (height / 2 - (dy > 0 ? EDGE_BOTTOM : EDGE)) / Math.abs(dy);
  const reach = Math.min(reachX, reachY);
  out.x = width / 2 + dx * reach;
  out.y = height / 2 + dy * reach;
  return out;
}

function distanceLabel(metres: number): string {
  if (metres >= 0.01 * AU) return `${(metres / AU).toFixed(3)} AU`;
  if (metres < 1000) return `${metres.toFixed(0)} m`;
  const km = metres / 1000;
  return `${km < 100 ? km.toFixed(1) : Math.round(km).toLocaleString("en-US")} km`;
}

export class Marker {
  readonly point: ScreenPoint = { x: 0, y: 0, onScreen: false, angle: 0 };
  visible = false;
  /** Drawn fainter, as for something behind the ground. */
  dimmed = false;
  distance = 0;
  labelX = 0;
  labelY = 0;
  private readonly pin: HTMLElement;
  private readonly label: HTMLElement;
  private readonly text: HTMLElement;
  private readonly name: HTMLElement;
  // What is on screen, so that unchanged positions build no strings.
  private x = NaN;
  private y = NaN;
  private angle = NaN;
  private textX = NaN;
  private textY = NaN;

  constructor(layer: HTMLElement, name: string, onClick?: () => void) {
    this.pin = element(layer, "div", "pin");
    this.label = element(layer, "div", "h-card pin-label");
    this.name = element(this.label, "span", "h-label", name);
    this.text = element(this.label, "span");
    this.pin.hidden = this.label.hidden = true;
    if (onClick) {
      for (const node of [this.pin, this.label]) {
        node.classList.add("clickable");
        node.addEventListener("click", onClick);
      }
    }
  }

  rename(name: string): void {
    if (this.name.textContent !== name) this.name.textContent = name;
  }

  /** `zoom` is the layer's. */
  draw(textDue: boolean, zoom: number): void {
    const appeared = this.visible && this.pin.hidden;
    if (this.pin.hidden === this.visible) this.pin.hidden = this.label.hidden = !this.visible;
    if (!this.visible) return;
    this.pin.classList.toggle("arrow", !this.point.onScreen);
    this.pin.classList.toggle("dimmed", this.dimmed);
    this.label.classList.toggle("dimmed", this.dimmed);
    if (textDue || appeared) {
      const text = distanceLabel(this.distance);
      if (this.text.textContent !== text) this.text.textContent = text;
    }
    const x = Math.round(this.point.x * 10) / 10;
    const y = Math.round(this.point.y * 10) / 10;
    const angle = this.point.onScreen ? 0 : Math.round(this.point.angle * 1000) / 1000;
    if (x !== this.x || y !== this.y || angle !== this.angle) {
      this.x = x;
      this.y = y;
      this.angle = angle;
      this.pin.style.transform = `translate(${x}px, ${y}px) rotate(${angle}rad)`;
    }
    // On whole pixels after the zoom.
    const textX = Math.round(this.labelX * zoom) / zoom;
    const textY = Math.round(this.labelY * zoom) / zoom;
    if (textX !== this.textX || textY !== this.textY) {
      this.textX = textX;
      this.textY = textY;
      this.label.style.transform = `translate(${textX}px, ${textY}px)`;
    }
  }
}

/** Marks over the view, behind the panels: where they are drawn and how their labels are kept apart. */
export class MarkLayer {
  readonly element: HTMLElement;
  private readonly all: Marker[] = [];
  private width = 0;
  height = 0;
  private inset = 0;
  private zoom = 1;

  constructor(root: HTMLElement) {
    this.element = element(root, "div", "markers");
    // First, so that marks pass behind the panels and never cover their text.
    root.prepend(this.element);
    // The root covers the canvas, so its size gives the aspect without reading layout each frame.
    let width = 0, height = 0, inset = 0;
    const measure = (): void => {
      this.zoom = Number(getComputedStyle(this.element).zoom) || 1;
      this.width = width / this.zoom;
      this.height = height / this.zoom;
      this.inset = inset / this.zoom;
    };
    new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      measure();
    }).observe(root);
    // Takes the docked panel's width from the style sheet.
    new ResizeObserver(([entry]) => {
      inset = entry.contentRect.width;
      measure();
    }).observe(element(root, "div", "markers-inset"));
    window.addEventListener(UI_SCALE_EVENT, measure);
  }

  get shown(): boolean {
    return !this.element.hidden && this.width > 0;
  }

  add(name: string, onClick?: () => void): Marker {
    const marker = new Marker(this.element, name, onClick);
    this.all.push(marker);
    return marker;
  }

  /** `orientation` turns camera axes into those of the offset. */
  place(marker: Marker, orientation: Quat, fovY: number, x: number, y: number, z: number): void {
    marker.distance = Math.hypot(x, y, z);
    project(marker.point, x, y, z, orientation, fovY, this.width, this.height, this.inset);
  }

  /** Labels sit under their marker (above, near the bottom) and stack instead of overlapping. */
  draw(textDue: boolean): void {
    const half = LABEL_WIDTH / 2;
    for (let i = 0; i < this.all.length; i++) {
      const marker = this.all[i];
      if (!marker.visible) continue;
      const { x, y } = marker.point;
      const above = y + 14 + LABEL_HEIGHT > this.height - BAR;
      marker.labelX = Math.max(half + 4, Math.min(this.width - this.inset - half - 4, x)) - half;
      marker.labelY = above ? y - 14 - LABEL_HEIGHT : y + 14;
      // A move can create a new clash with an earlier label, so look once per earlier marker.
      for (let pass = 0; pass < i; pass++) {
        for (let j = 0; j < i; j++) {
          const other = this.all[j];
          if (
            other.visible &&
            Math.abs(marker.labelX - other.labelX) < LABEL_WIDTH &&
            Math.abs(marker.labelY - other.labelY) < LABEL_HEIGHT
          ) {
            marker.labelY = other.labelY + (above ? -LABEL_HEIGHT : LABEL_HEIGHT);
          }
        }
      }
    }
    for (const marker of this.all) marker.draw(textDue, this.zoom);
  }
}

export class Markers {
  private readonly layer: MarkLayer;
  private readonly sun: Marker;
  private readonly planet: Marker;
  private readonly start: Marker;
  private started: { readonly body: Body; readonly at: Vec3 } | null = null;

  constructor(root: HTMLElement) {
    this.layer = new MarkLayer(root);
    this.layer.element.hidden = true;
    this.sun = this.layer.add("Sun");
    this.planet = this.layer.add("Planet");
    this.start = this.layer.add("Start");
  }

  toggle(): void {
    this.layer.element.hidden = !this.layer.element.hidden;
  }

  /** `body` is the one the camera is at. */
  update(view: ViewState, body: Body, textDue: boolean): void {
    const s = view.surfacePos;
    const { radius } = body;
    this.started ??= { body, at: [s[0], s[1], s[2]] };
    if (!this.layer.shown) return;

    const o = view.sunOffset;
    this.place(this.sun, view, o[0], o[1], o[2]);
    this.sun.visible = this.discWidth(SUN.radius, this.sun.distance, view.fovY) <= 60;

    this.place(this.planet, view, -s[0], -s[1], -s[2]);
    this.planet.visible =
      (view.altitudeSea === null || view.altitudeSea > 2_000_000) &&
      this.discWidth(radius, this.planet.distance, view.fovY) <= 300;

    const a = this.started.at;
    const dx = a[0] - s[0];
    const dy = a[1] - s[1];
    const dz = a[2] - s[2];
    this.place(this.start, view, dx, dy, dz);
    this.start.visible = this.started.body === body && view.altitudeSea !== null && this.start.distance >= 30;
    // Hidden when the sight line passes under the surface.
    const length2 = this.start.distance ** 2;
    const t = length2 > 0 ? Math.max(0, Math.min(1, -(s[0] * dx + s[1] * dy + s[2] * dz) / length2)) : 0;
    this.start.dimmed =
      Math.hypot(s[0] + t * dx, s[1] + t * dy, s[2] + t * dz) <
      Math.min(radius, Math.hypot(a[0], a[1], a[2])) - 10;

    this.layer.draw(textDue);
  }

  private place(marker: Marker, view: ViewState, x: number, y: number, z: number): void {
    this.layer.place(marker, view.orientation, view.fovY, x, y, z);
  }

  private discWidth(radius: number, distance: number, fovY: number): number {
    if (distance <= radius) return Infinity;
    return (radius / Math.sqrt(distance ** 2 - radius ** 2) / Math.tan(fovY / 2)) * this.layer.height;
  }
}
