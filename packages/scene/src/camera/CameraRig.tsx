import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import { Vector3, type PerspectiveCamera } from 'three';
import { frameBounds, type Bounds } from '../layout/framing';
import { clampLift, clampPan, clampView, DEFAULT_VIEW, dragVertical, liftRange, orbitPosition, panView, zoomAround, type UserView } from './orbit';

/** Lets the page orbit, zoom and move the camera (mouse, touch, buttons) on top of the automatic framing. */
export interface CameraHandle {
  /** Multiplies the distance (> 1 zooms out). */
  zoomBy(factor: number): void;
  /** Like `zoomBy`, keeping what is `ox`, `oy` pixels from the screen centre under the fingers. */
  zoomAt(factor: number, ox: number, oy: number): void;
  /** Double tap: zooms in on that point, or back out to the usual framing when already zoomed in. */
  toggleZoomAt(ox: number, oy: number): void;
  /** Mouse drag in pixels: sideways orbits; vertically travels along towers taller than the view, then tilts. */
  dragBy(dx: number, dy: number): void;
  /** One-finger drag in pixels: sideways orbits, vertically tilts. */
  rotateBy(dx: number, dy: number): void;
  /** Two-finger move in pixels: the scene follows the fingers. */
  panBy(dx: number, dy: number): void;
}

interface CameraRigProps {
  bounds: Bounds;
  /** Degrees of downward tilt. */
  pitch?: number;
  margin?: number;
  /** See FramingOptions.maxHeightFactor. Omit to always fit the full height (e.g. when focused). */
  maxHeightFactor?: number;
  /** Higher = snappier. Exponential smoothing rate per second. */
  stiffness?: number;
  handle?: Ref<CameraHandle>;
}

/** Radians per pixel dragged. */
const ORBIT_SPEED = 0.006;

/** Double tap zooms in to this much of the usual distance. */
const TAP_ZOOM = 0.5;

/** Smoothing rate for the user's own orbit/zoom: quick enough to feel attached to the pointer. */
const USER_STIFFNESS = 14;

/** Eases the camera to frame `bounds`. Works with frameloop="demand": keeps invalidating only while moving. */
export function CameraRig({ bounds, pitch = 14, margin = 0.08, maxHeightFactor, stiffness = 4, handle }: CameraRigProps) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const elevation = (pitch * Math.PI) / 180;

  const goal = useMemo(() => {
    const f = frameBounds(bounds, {
      fovY: camera.fov,
      aspect: size.width / Math.max(1, size.height),
      pitch,
      margin,
      minDistance: 5,
      ...(maxHeightFactor !== undefined && { maxHeightFactor }),
    });
    const target = new Vector3(...f.target);
    return { target, framed: f.framed, distance: new Vector3(...f.position).distanceTo(target) };
  }, [bounds, camera.fov, size.width, size.height, pitch, margin, maxHeightFactor]);

  // Where the camera is now (smoothed towards `goal` and `view`).
  const current = useRef<{ target: Vector3; distance: number; view: UserView } | null>(null);
  const view = useRef<UserView>(DEFAULT_VIEW);

  useImperativeHandle(handle, () => {
    // World height of one pixel at the target, so the scene follows the finger.
    const unitsPerPixel = (zoom: number) => (2 * goal.distance * zoom * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.height);
    const target: [number, number, number] = [goal.target.x, goal.target.y, goal.target.z];
    /** Stores a moved view with lift and pan already inside their limits, so moving back never has slack to undo. */
    const settle = (v: UserView) => {
      const c = clampView(v, elevation);
      view.current = { ...c, lift: clampLift(c.lift, liftRange(bounds, goal.framed, c.zoom)), pan: clampPan(c.pan, bounds, target) };
      invalidate();
    };
    const zoomAt = (factor: number, ox: number, oy: number) => settle(zoomAround(view.current, factor, ox, oy, unitsPerPixel(view.current.zoom)));
    return {
      zoomBy: (factor) => {
        view.current = clampView({ ...view.current, zoom: view.current.zoom * factor }, elevation);
        invalidate();
      },
      zoomAt,
      toggleZoomAt: (ox, oy) => {
        const z = view.current.zoom;
        // Back out: the usual distance, centred again (the height along a tall tower stays).
        if (z < 0.9) settle({ ...view.current, zoom: 1, pan: [0, 0] });
        else zoomAt(TAP_ZOOM / z, ox, oy);
      },
      dragBy: (dx, dy) => {
        const v = view.current;
        const dragged = dragVertical(v, dy, liftRange(bounds, goal.framed, v.zoom), unitsPerPixel(v.zoom), ORBIT_SPEED);
        view.current = clampView({ ...dragged, yaw: v.yaw - dx * ORBIT_SPEED }, elevation);
        invalidate();
      },
      rotateBy: (dx, dy) => {
        const v = view.current;
        view.current = clampView({ ...v, yaw: v.yaw - dx * ORBIT_SPEED, pitch: v.pitch + dy * ORBIT_SPEED }, elevation);
        invalidate();
      },
      panBy: (dx, dy) => settle(panView(view.current, dx, dy, unitsPerPixel(view.current.zoom))),
    };
  }, [elevation, invalidate, goal, bounds, camera, size.height]);

  /** Where the user's lift may actually go with the current framing and zoom. */
  const liftGoal = () => clampLift(view.current.lift, liftRange(bounds, goal.framed, view.current.zoom));
  /** Where the user's move may actually go: over the framed scene (a new focus pulls it in). */
  const panGoal = () => clampPan(view.current.pan, bounds, [goal.target.x, goal.target.y, goal.target.z]);

  const place = () => {
    const c = current.current!;
    const t = new Vector3(c.target.x + c.view.pan[0], c.target.y + c.view.lift, c.target.z + c.view.pan[1]);
    camera.position.set(...orbitPosition([t.x, t.y, t.z], c.distance * c.view.zoom, elevation + c.view.pitch, c.view.yaw));
    camera.lookAt(t);
  };

  useEffect(() => {
    if (!current.current) {
      // First framing: jump instead of flying in from the default camera position.
      current.current = { target: goal.target.clone(), distance: goal.distance, view: { ...view.current, lift: liftGoal(), pan: panGoal() } };
      place();
    }
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, camera, invalidate]);

  useFrame((_, delta) => {
    const c = current.current;
    if (!c) return;
    const dt = Math.min(delta, 1 / 30);
    const k = 1 - Math.exp(-dt * stiffness);
    const ku = 1 - Math.exp(-dt * USER_STIFFNESS);
    const v = view.current;
    const lift = liftGoal();
    const pan = panGoal();
    // While the framing itself moves (focus changes), lift keeps its pace so the camera does not dip first.
    const reframing = c.target.distanceToSquared(goal.target) > 1e-2 || Math.abs(c.distance - goal.distance) > 1e-1;
    c.target.lerp(goal.target, k);
    c.distance += (goal.distance - c.distance) * k;
    c.view = {
      yaw: c.view.yaw + (v.yaw - c.view.yaw) * ku,
      pitch: c.view.pitch + (v.pitch - c.view.pitch) * ku,
      zoom: c.view.zoom + (v.zoom - c.view.zoom) * ku,
      lift: c.view.lift + (lift - c.view.lift) * (reframing ? k : ku),
      pan: [c.view.pan[0] + (pan[0] - c.view.pan[0]) * (reframing ? k : ku), c.view.pan[1] + (pan[1] - c.view.pan[1]) * (reframing ? k : ku)],
    };
    place();
    const moving =
      c.target.distanceToSquared(goal.target) > 1e-6 ||
      Math.abs(c.distance - goal.distance) > 1e-3 ||
      Math.abs(c.view.yaw - v.yaw) > 1e-4 ||
      Math.abs(c.view.pitch - v.pitch) > 1e-4 ||
      Math.abs(c.view.zoom - v.zoom) > 1e-4 ||
      Math.abs(c.view.lift - lift) > 1e-3 ||
      Math.abs(c.view.pan[0] - pan[0]) > 1e-3 ||
      Math.abs(c.view.pan[1] - pan[1]) > 1e-3;
    if (moving) invalidate();
  });

  return null;
}
