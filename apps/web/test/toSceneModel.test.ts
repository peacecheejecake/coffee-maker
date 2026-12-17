import { asPlayerId, project } from '@coffee/core';
import { createTranslator } from '@coffee/theme';
import { describe, expect, it } from 'vitest';
import { createDemoLedger } from '../src/demo/demoLedger';
import { cupHint, toSceneModel } from '../src/model/toSceneModel';

describe('toSceneModel', () => {
  const TODAY = '2026-10-23';
  const state = project(createDemoLedger(TODAY).events);

  it('maps every active player to a tower in join order', () => {
    const m = toSceneModel(state, TODAY);
    expect(m.towers.map((t) => [t.name, t.cups.length, t.grade])).toEqual([
      ['지원', 0, 'AAA'],
      ['민수', 7, 'C'],
      ['하나', 3, 'B'],
      ['준호', 12, 'D'],
      ['서연', 1, 'A'],
      ['태민', 34, 'D'],
    ]);
  });

  it('crowns the biggest debtor and ages cups by issue date', () => {
    const m = toSceneModel(state, TODAY);
    expect(m.towers.filter((t) => t.crowned).map((t) => t.name)).toEqual(['태민']);
    const taemin = m.towers.find((t) => t.name === '태민')!;
    expect(taemin.cups[0]!.age).toBe('rip');
    expect(taemin.cups.at(-1)!.age).toBe('fresh');
  });

  it('keeps focus only for existing towers', () => {
    expect(toSceneModel(state, TODAY, 'demo-p2').focusId).toBe('demo-p2');
    expect(toSceneModel(state, TODAY, 'nope').focusId).toBeNull();
  });

  it('hides archived players', () => {
    const id = asPlayerId('demo-p1');
    const archived = { ...state, players: { ...state.players, [id]: { ...state.players[id]!, archived: true } } };
    expect(toSceneModel(archived, TODAY).towers.map((t) => t.name)).not.toContain('지원');
  });

  it('keeps spectators on stage with a caption', () => {
    const id = asPlayerId('demo-p2');
    const watching = { ...state, spectators: { [id]: true as const } };
    const towers = toSceneModel(watching, TODAY, null, { spectator: '관전' }).towers;
    expect(towers.find((t) => t.name === '민수')).toMatchObject({ tag: '관전', cups: { length: 7 } });
    expect(towers.filter((t) => t.tag !== undefined).map((t) => t.name)).toEqual(['민수']);
  });
});

describe('cupHint', () => {
  const t = createTranslator('underworld');
  const cup = (issuedOn: string) => ({ id: issuedOn, age: 'fresh' as const, issuedOn });

  it('says when a cup was stacked and how long ago', () => {
    expect(cupHint([cup('2026-09-23')], '2026-10-23', t)).toBe('2026-09-23에 쌓임 · 30일 전');
    expect(cupHint([cup('2026-10-23')], '2026-10-23', t)).toBe('2026-10-23에 쌓임 · 오늘');
  });

  it('gives the date range of a carrier box', () => {
    expect(cupHint([cup('2026-09-01'), cup('2026-09-20')], '2026-10-23', t)).toBe('2026-09-01 ~ 2026-09-20에 쌓임 · 2잔');
  });
});
