import { describe, expect, it } from 'vitest';
import { clampLift, clampPan, clampView, DEFAULT_VIEW, dragVertical, ELEVATION_MAX, ELEVATION_MIN, liftRange, orbitPosition, panView, screenRight, zoomAround, ZOOM_MAX, ZOOM_MIN } from '../src/camera/orbit';
import { frameBounds, type Bounds } from '../src/layout/framing';

describe('camera orbit', () => {
  it('with no user input lands exactly where the automatic framing puts the camera', () => {
    const f = frameBounds({ min: [-3, 0, -1], max: [3, 4, 1] }, { fovY: 35, aspect: 1.6, pitch: 14, margin: 0.06, minDistance: 5 });
    const d = Math.hypot(...f.position.map((p, i) => p - f.target[i]!));
    const p = orbitPosition(f.target, d, (14 * Math.PI) / 180, 0);
    p.forEach((v, i) => expect(v).toBeCloseTo(f.position[i]!, 9));
  });

  it('keeps the distance while turning', () => {
    const p = orbitPosition([1, 2, 3], 10, 0.4, 2);
    expect(Math.hypot(p[0] - 1, p[1] - 2, p[2] - 3)).toBeCloseTo(10, 9);
  });

  it('clamps zoom and elevation, not yaw', () => {
    const base = 0.25;
    const far = clampView({ yaw: 9, pitch: 5, zoom: 100, lift: 2, pan: [0, 0] }, base);
    expect(far).toEqual({ yaw: 9, pitch: ELEVATION_MAX - base, zoom: ZOOM_MAX, lift: 2, pan: [0, 0] });
    const near = clampView({ yaw: 0, pitch: -5, zoom: 0, lift: 0, pan: [0, 0] }, base);
    expect(near.zoom).toBe(ZOOM_MIN);
    expect(base + near.pitch).toBeCloseTo(ELEVATION_MIN, 12);
  });
});

describe('travelling up tall towers', () => {
  const box = (top: number): Bounds => ({ min: [-3, 0, -1], max: [3, top, 1] });
  const full = box(20);
  const framed = box(8);

  it('starts at the floor and reaches past the top of the highest tower', () => {
    const r = liftRange(full, framed, 1);
    expect(r.min).toBe(0);
    expect(4 + r.max + 4).toBeGreaterThan(20);
  });

  it('zooming out keeps the floor in place until everything fits, then centres', () => {
    const r = liftRange(full, framed, 2);
    expect(clampLift(0, r)).toBeCloseTo(4); // view centre 8, half height 8: the floor is still the bottom edge
    const all = liftRange(full, framed, 3.5);
    expect(all.min).toBe(all.max);
    expect(4 + all.min).toBeCloseTo(10.6);
  });

  it('has nowhere to go when the whole scene is framed, so a drag only tilts', () => {
    const r = liftRange(framed, framed, 1);
    expect(r).toEqual({ min: 0, max: 0 });
    const v = dragVertical(DEFAULT_VIEW, 50, r, 0.01, 0.006);
    expect(v.lift).toBe(0);
    expect(v.pitch).toBeCloseTo(0.3);
  });

  it('drags along the tower first, tilts at the end, and reverses in the opposite order', () => {
    const r = { min: 0, max: 5 };
    const up = dragVertical(DEFAULT_VIEW, 300, r, 0.1, 0.006);
    expect(up).toMatchObject({ lift: 5 });
    expect(up.pitch).toBeCloseTo(250 * 0.006);
    const middle = dragVertical(up, -270, r, 0.1, 0.006);
    expect(middle.pitch).toBeCloseTo(0);
    expect(middle.lift).toBeCloseTo(3);
  });

  it('screen right follows the camera around', () => {
    // Camera at yaw 0 sits on +z looking at -z: right is +x. A quarter turn puts it on +x: right is -z.
    screenRight(0).forEach((v, i) => expect(v).toBeCloseTo([1, 0][i]!, 9));
    screenRight(Math.PI / 2).forEach((v, i) => expect(v).toBeCloseTo([0, -1][i]!, 9));
  });

  it('two-finger move drags the scene with the fingers', () => {
    // Fingers right and down by 10 px: the target goes left (the scene right) and up (the scene down).
    const v = panView(DEFAULT_VIEW, 10, 10, 0.1);
    expect(v.pan[0]).toBeCloseTo(-1);
    expect(v.pan[1]).toBeCloseTo(0);
    expect(v.lift).toBeCloseTo(1);
  });

  it('zooming around a point keeps it under the fingers', () => {
    const upp = 0.1;
    const v = zoomAround(DEFAULT_VIEW, 0.5, 100, -40, upp);
    expect(v.zoom).toBe(0.5);
    // The point 100 px right and 40 px up is 10 / 4 units off the target before, and must be after.
    const after = upp * 0.5;
    expect(v.pan[0] + 100 * after).toBeCloseTo(10);
    expect(v.lift - -40 * after).toBeCloseTo(4);
  });

  it('zooming around a point stops with the zoom limit', () => {
    const v = zoomAround({ ...DEFAULT_VIEW, zoom: ZOOM_MIN }, 0.5, 100, 0, 0.1);
    expect(v).toEqual({ ...DEFAULT_VIEW, zoom: ZOOM_MIN, pan: [0, 0] });
  });

  it('keeps the moved target over the scene', () => {
    const b: Bounds = { min: [-3, 0, -1], max: [5, 4, 1] };
    expect(clampPan([10, -10], b, [1, 2, 0])).toEqual([4, -1]);
    expect(clampPan([-1, 0.5], b, [1, 2, 0])).toEqual([-1, 0.5]);
  });
});
