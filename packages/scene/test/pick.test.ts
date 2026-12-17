import { describe, expect, it } from 'vitest';
import { PEDESTAL, STACK_STEP } from '../src/layout/dimensions';
import { pickItem } from '../src/layout/pick';
import { stackItems } from '../src/layout/stack';

const cups = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, age: 'fresh' as const, issuedOn: '2026-10-01' }));
const forward = { x: 0, y: 0, z: -1 };

describe('pickItem', () => {
  const { items, height } = stackItems(cups(3));

  it('finds the cup at the height the ray enters', () => {
    const at = (i: number) => ({ x: 0, y: PEDESTAL.height + STACK_STEP * (i + 0.5), z: 5 });
    expect([0, 1, 2].map((i) => pickItem(items, at(i), forward)?.id)).toEqual(['c0', 'c1', 'c2']);
  });

  it('finds the top cup from straight above', () => {
    expect(pickItem(items, { x: 0, y: 20, z: 0 }, { x: 0, y: -1, z: 0 })?.id).toBe('c2');
  });

  it('misses beside, above and behind the stack', () => {
    expect(pickItem(items, { x: 0.6, y: 1, z: 5 }, forward)).toBeNull();
    expect(pickItem(items, { x: 0, y: height + 0.1, z: 5 }, forward)).toBeNull();
    expect(pickItem(items, { x: 0, y: 1, z: -5 }, forward)).toBeNull();
  });

  it('finds a carrier box along with the cups packed in it', () => {
    const hit = pickItem(stackItems(cups(25)).items, { x: 0, y: PEDESTAL.height + 0.5, z: 5 }, forward);
    expect(hit?.kind === 'box' && hit.contents.map((c) => c.id)).toEqual(cups(10).map((c) => c.id));
  });
});
