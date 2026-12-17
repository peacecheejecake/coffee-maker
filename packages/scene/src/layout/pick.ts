import { CARRIER_BOX, CUP, STACK_STEP } from './dimensions';
import type { StackItem } from './stack';

type Vec = { x: number; y: number; z: number };

/** Distance along the ray to an upright cylinder on the y axis (side or either cap), or null when it misses. */
function hitCylinder(o: Vec, d: Vec, radius: number, bottom: number, top: number): number | null {
  let near = 0;
  let far = Infinity;
  const a = d.x * d.x + d.z * d.z;
  const c = o.x * o.x + o.z * o.z - radius * radius;
  if (a < 1e-12) {
    if (c > 0) return null;
  } else {
    const b = o.x * d.x + o.z * d.z;
    const disc = b * b - a * c;
    if (disc < 0) return null;
    near = Math.max(near, (-b - Math.sqrt(disc)) / a);
    far = Math.min(far, (-b + Math.sqrt(disc)) / a);
  }
  if (Math.abs(d.y) < 1e-12) {
    if (o.y < bottom || o.y > top) return null;
  } else {
    const t1 = (bottom - o.y) / d.y;
    const t2 = (top - o.y) / d.y;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far ? near : null;
}

/** The cup or carrier box a ray (in tower-local space) hits first. The small stacking jitter is ignored. */
export function pickItem(items: readonly StackItem[], origin: Vec, direction: Vec): StackItem | null {
  let best: StackItem | null = null;
  let bestT = Infinity;
  for (const item of items) {
    const [radius, height] = item.kind === 'box' ? [CARRIER_BOX.width / 2, CARRIER_BOX.height] : [CUP.topRadius, STACK_STEP];
    const t = hitCylinder(origin, direction, radius, item.y, item.y + height);
    if (t !== null && t < bestT) {
      best = item;
      bestT = t;
    }
  }
  return best;
}
