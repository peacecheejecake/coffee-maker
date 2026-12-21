import type { Bounds, Vec3 } from '../layout/framing';

/**
 * The user's adjustments on top of the automatic framing. Mouse: drag to orbit and travel up the towers,
 * wheel / buttons to zoom, middle-button or ⌘/ctrl drag to orbit and tilt. Touch: one finger orbits, two fingers pinch-zoom and move, double tap zooms.
 */
export interface UserView {
  /** Radians around the vertical axis through the framed target (0 = straight on). */
  yaw: number;
  /** Radians added to the framing's downward tilt. */
  pitch: number;
  /** Multiplies the framing distance (< 1 is closer). */
  zoom: number;
  /** World units the view is raised above the framed target, before `liftRange` limits it. */
  lift: number;
  /** World x/z offset of the target from the framed target (two-finger move), before `clampPan` limits it. */
  pan: [number, number];
}

export const DEFAULT_VIEW: UserView = { yaw: 0, pitch: 0, zoom: 1, lift: 0, pan: [0, 0] };
export const ZOOM_MIN = 0.35;
export const ZOOM_MAX = 2.5;
/** Absolute camera elevation limits: never under the floor, never straight down. */
export const ELEVATION_MIN = (3 * Math.PI) / 180;
export const ELEVATION_MAX = (70 * Math.PI) / 180;
/** Pointer travel (px) after which a press counts as a drag rather than a tap. */
export const DRAG_THRESHOLD = 6;

/** Keeps the zoom and the resulting elevation (`basePitch + pitch`) within limits. */
export function clampView(view: UserView, basePitch: number): UserView {
  return {
    ...view,
    pitch: Math.min(ELEVATION_MAX, Math.max(ELEVATION_MIN, basePitch + view.pitch)) - basePitch,
    zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.zoom)),
  };
}

/** Space above a cut-off tower's last cup for its crown and flag. */
const HEADROOM = 1.2;

export interface LiftRange {
  min: number;
  max: number;
}

/**
 * How far the view may travel vertically from the framed target. `full` is everything there is to see,
 * `framed` the part the automatic framing shows (its top may be cut off). The view stops where the floor
 * or the highest tower reaches its usual place on screen, so zooming out reveals the towers rather than
 * empty floor. Once everything fits, the only position left is the middle.
 */
export function liftRange(full: Bounds, framed: Bounds, zoom: number): LiftRange {
  const bottom = full.min[1];
  const top = full.max[1] + (framed.max[1] < full.max[1] ? HEADROOM : 0);
  const center = (framed.min[1] + framed.max[1]) / 2;
  const half = ((framed.max[1] - framed.min[1]) / 2) * zoom;
  const min = bottom + half - center;
  const max = top - half - center;
  if (min < max) return { min, max };
  const middle = (bottom + top) / 2 - center;
  return { min: middle, max: middle };
}

export const clampLift = (lift: number, range: LiftRange) => Math.min(range.max, Math.max(range.min, lift));

/** Keeps the moved target over the floor area of `bounds`, so the scene can never be pushed out of sight. */
export function clampPan(pan: readonly [number, number], bounds: Bounds, target: Vec3): [number, number] {
  const clamp = (v: number, i: 0 | 2) => Math.min(bounds.max[i] - target[i], Math.max(bounds.min[i] - target[i], v));
  return [clamp(pan[0], 0), clamp(pan[1], 2)];
}

/** World x/z direction that moves the target to the right on screen when the camera is turned by `yaw`. */
export const screenRight = (yaw: number): [number, number] => [Math.cos(yaw), -Math.sin(yaw)];

/**
 * Zooms by `factor` around a point `ox`, `oy` pixels from the screen centre (right / down positive),
 * so that what is under the fingers stays there. `unitsPerPixel` is at the current zoom.
 */
export function zoomAround(view: UserView, factor: number, ox: number, oy: number, unitsPerPixel: number): UserView {
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.zoom * factor));
  const keep = 1 - zoom / view.zoom;
  const [rx, rz] = screenRight(view.yaw);
  const side = ox * unitsPerPixel * keep;
  return { ...view, zoom, lift: view.lift - oy * unitsPerPixel * keep, pan: [view.pan[0] + rx * side, view.pan[1] + rz * side] };
}

/** Two-finger move by `dx`, `dy` pixels: the scene follows the fingers (sideways pans, vertically travels the towers). */
export function panView(view: UserView, dx: number, dy: number, unitsPerPixel: number): UserView {
  const [rx, rz] = screenRight(view.yaw);
  const side = -dx * unitsPerPixel;
  return { ...view, lift: view.lift + dy * unitsPerPixel, pan: [view.pan[0] + rx * side, view.pan[1] + rz * side] };
}

/**
 * Applies a vertical drag (`dy` pixels, positive = pulling the scene down). It first undoes a tilt the
 * other way, then travels along the towers, and only tilts the camera once there is nowhere left to go.
 */
export function dragVertical(view: UserView, dy: number, range: LiftRange, unitsPerPixel: number, radiansPerPixel: number): UserView {
  let rest = dy;
  let { pitch } = view;
  if (pitch * rest < 0) {
    const used = Math.sign(rest) * Math.min(Math.abs(rest), Math.abs(pitch) / radiansPerPixel);
    pitch += used * radiansPerPixel;
    rest -= used;
  }
  const from = clampLift(view.lift, range);
  const lift = clampLift(from + rest * unitsPerPixel, range);
  rest -= (lift - from) / unitsPerPixel;
  return { ...view, pitch: pitch + rest * radiansPerPixel, lift };
}

/** Camera position `distance` away from `target`, raised by `elevation` and turned by `yaw` (0 = on +z). */
export function orbitPosition(target: Vec3, distance: number, elevation: number, yaw: number): Vec3 {
  const flat = distance * Math.cos(elevation);
  return [target[0] + flat * Math.sin(yaw), target[1] + distance * Math.sin(elevation), target[2] + flat * Math.cos(yaw)];
}
