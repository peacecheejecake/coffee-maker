import {
  activePlayers,
  creditGrade,
  cupAge,
  daysBetween,
  isSpectator,
  outstanding,
  playerStats,
  streak,
  type EventId,
  type LedgerState,
  type PlayerId,
  type WorkDate,
} from '@coffee/core';
import type { CupView, SceneModel } from '@coffee/scene';
import type { Translate } from '@coffee/theme';

/** Words the scene prints but cannot translate itself. */
export interface SceneLabels {
  /** Caption above a spectator's plaque. */
  spectator: string;
}

/** Maps ledger state to what the 3D scene draws. The scene never sees domain types. */
export function toSceneModel(
  state: LedgerState,
  today: WorkDate,
  focusId: string | null = null,
  labels: SceneLabels = { spectator: '관전 중' },
): SceneModel {
  const players = activePlayers(state);
  const top = Math.max(0, ...players.map((p) => outstanding(state, p.id)));
  const open = state.proposalOrder.flatMap((id) => {
    const p = state.proposals[id];
    return p && p.status === 'open' ? [p] : [];
  });
  // A player's ballot on the most recent open proposal they voted on.
  const ballotOf = (id: PlayerId) => [...open].reverse().find((p) => p.votes[id] !== undefined)?.votes[id] ?? null;
  const underReview = (sourceId: EventId) => {
    const pid = state.lates[sourceId]?.openProposalId;
    return !!pid && state.proposals[pid]?.status === 'open';
  };
  return {
    focusId: focusId && players.some((p) => p.id === focusId) ? focusId : null,
    towers: players.map((p) => {
      const tower = state.towers[p.id];
      const cups = tower?.cups ?? [];
      return {
        id: p.id,
        name: p.name,
        color: p.appearance.color,
        ...(p.appearance.emoji !== undefined && { emoji: p.appearance.emoji }),
        grade: creditGrade(cups.length),
        cups: cups.map((c) => ({
          id: c.id,
          age: cupAge(c.issuedOn, today),
          issuedOn: c.issuedOn,
          ...(underReview(c.sourceId) && { underReview: true }),
        })),
        receivedCount: tower?.received.length ?? 0,
        crowned: top > 0 && cups.length === top,
        ballot: ballotOf(p.id),
        lotus: cups.length === 0 && playerStats(state, p.id).cupsRedeemed > 0,
        streak: streak(state, p.id),
        ...(isSpectator(state, p.id) && { tag: labels.spectator }),
      };
    }),
  };
}

/** Tooltip for a hovered cup, or for a carrier box holding several: when it was stacked and how long ago. */
export function cupHint(cups: readonly CupView[], today: WorkDate, t: Translate): string {
  const dates = cups.map((c) => c.issuedOn).sort();
  const from = dates[0];
  const to = dates.at(-1);
  if (from === undefined || to === undefined) return '';
  if (cups.length > 1) return t('cup.hintBox', { from, to, cups: cups.length });
  const days = daysBetween(from, today);
  return days > 0 ? t('cup.hint', { date: from, days }) : t('cup.hintToday', { date: from });
}
