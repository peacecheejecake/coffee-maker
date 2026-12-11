import {
  createFakeGeolocation,
  createLedgerStore,
  createMemoryPhoneApproval,
  createMemoryStores,
  type LedgerStore,
  type LocateResult,
} from '@coffee/app';
import { checkInQrFor, type Workplace } from '@coffee/core';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckInButton } from '../src/Attendance';
import { LedgerProvider } from '../src/context';
import { ApproveScreen } from '../src/PhoneApproval';
import { Toasts } from '../src/Toasts';

const OFFICE: Workplace = { lat: 37.5665, lng: 126.978, radiusMeters: 150 };
const at = (lat: number, accuracyMeters: number) => ({ ok: true as const, fix: { lat, lng: 126.978, accuracyMeters } });
const INSIDE = at(37.5666, 15);
const AWAY = at(37.58, 15);
/** What a browser on wired LAN reports: guessed from the IP address. */
const BY_IP = at(37.57, 5_000);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

/** The PC of 지원 (solo attendance group), located by IP; adopted Fri 10-23, clock Mon 10-26 09:05. */
async function pc({ workplace = OFFICE as Workplace | null, qr = false, position = BY_IP as LocateResult } = {}) {
  const now = { at: Date.parse('2026-10-23T00:05:00Z') };
  let seq = 0;
  const relay = createMemoryPhoneApproval();
  const store = createLedgerStore({
    ...createMemoryStores(),
    geolocation: createFakeGeolocation(position),
    phoneApproval: relay,
    clock: { now: () => new Date(now.at) },
    newId: () => `id${++seq}`,
  });
  await store.getState().createGroup({ ownerName: '지원', appearance: { color: '#f00' }, timeZone: 'Asia/Seoul' });
  const base = store.getState().ledger.rulesets.at(-1)!.ruleset;
  const ruleset = { ...base, ...(workplace && { workplace }), ...(qr && { checkInQr: checkInQrFor('ABCDEFGHJKLMNPQRSTUV') }) };
  await store.getState().dispatch({ type: 'AdoptRules', ruleset });
  now.at += 3 * 86_400_000;
  await store.getState().locate();
  return { store, relay };
}

const renderPc = (store: LedgerStore) =>
  render(
    <LedgerProvider store={store}>
      <CheckInButton />
      <Toasts />
    </LedgerProvider>,
  );
const approveButton = () => screen.queryByRole('button', { name: /폰으로 승인/ });
const checkedIn = (store: LedgerStore) => store.getState().ledger.attendance.days[`${store.getState().me}|2026-10-26`];

describe('on the PC', () => {
  it('a PC that cannot locate itself checks in with the position of the phone', async () => {
    const { store, relay } = await pc();
    renderPc(store);
    expect(screen.getByRole('button', { name: /위치가 부정확합니다/ })).toHaveProperty('disabled', true);
    await userEvent.click(approveButton()!);
    expect(await screen.findByRole('img', { name: '승인 QR' })).toBeTruthy();

    const token = relay.tokens.at(-1)!;
    let answer;
    await act(async () => void (answer = await relay.send(token, AWAY.fix)));
    expect(answer).toEqual({ ok: false, code: 'OutsideWorkplace' });
    expect(screen.getByText(/승인되지 않았습니다: 출두 구역 밖입니다/)).toBeTruthy();
    expect(checkedIn(store)).toBeUndefined();

    await act(async () => void (answer = await relay.send(token, INSIDE.fix)));
    expect(answer).toEqual({ ok: true });
    expect(checkedIn(store)).toBe('checkIn');
    expect(await screen.findByText(/5분 늦은 출두/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('img', { name: '승인 QR' })).toBeNull());
    expect(approveButton()).toBeNull();
  });

  it('every opening makes a new QR, and a closed one no longer works', async () => {
    const { store, relay } = await pc();
    renderPc(store);
    for (let i = 0; i < 2; i++) {
      await userEvent.click(approveButton()!);
      await screen.findByRole('img', { name: '승인 QR' });
      await userEvent.click(screen.getByRole('button', { name: '닫기' }));
    }
    expect(new Set(relay.tokens).size).toBe(relay.tokens.length);
    for (const token of relay.tokens) {
      expect(await relay.send(token, INSIDE.fix)).toEqual({ ok: false, code: 'NoAnswer' });
    }
    expect(checkedIn(store)).toBeUndefined();
  });

  const mainButton = () => screen.queryByRole('button', { name: /출두 체크|QR 찍고|위치를 알 수 없습니다|위치 확인 중|부정확/ });
  const retryButton = () => screen.queryByRole('button', { name: '위치 다시 확인' });

  it.each([false, true])('takes the place of the button when the position is unknown (check-in QR: %s)', async (qr) => {
    renderPc((await pc({ position: { ok: false, reason: 'unavailable' }, qr })).store);
    expect(approveButton()).toBeTruthy();
    expect(mainButton()).toBeNull();
    expect(retryButton()).toBeNull();
  });

  it('stands next to a label that says more, where trying again reports back', async () => {
    renderPc((await pc()).store);
    expect(approveButton()).toBeTruthy();
    await userEvent.click(retryButton()!);
    // Once on the button, once in the toast.
    expect(await screen.findAllByText(/위치가 부정확합니다/)).toHaveLength(2);
    cleanup();
    renderPc((await pc({ position: { ok: false, reason: 'denied' } })).store);
    expect(screen.getByRole('button', { name: /위치 권한이 필요합니다/ })).toBeTruthy();
    expect(approveButton()).toBeTruthy();
  });

  it.each([false, true])('is hidden while locating, until the browser is taking too long (check-in QR: %s)', async (qr) => {
    const { store } = await pc({ qr });
    vi.useFakeTimers();
    try {
      store.setState({ place: { kind: 'locating' } });
      renderPc(store);
      act(() => void vi.advanceTimersByTime(14_000));
      expect(screen.getByRole('button', { name: /위치 확인 중/ })).toBeTruthy();
      expect(approveButton()).toBeNull();
      expect(retryButton()).toBeNull();
      act(() => void vi.advanceTimersByTime(1_000));
      expect(approveButton()).toBeTruthy();
      expect(mainButton()).toBeNull();
      // A late answer still counts.
      act(() => store.setState({ place: { kind: 'inside', distanceMeters: 5, accuracyMeters: 15, at: 0 } as never }));
      expect(mainButton()).toHaveProperty('disabled', false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a phone that cannot locate itself keeps the label and the retry', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
    renderPc((await pc({ position: { ok: false, reason: 'unavailable' } })).store);
    expect(mainButton()).toHaveProperty('disabled', true);
    expect(retryButton()).toBeTruthy();
    expect(approveButton()).toBeNull();
  });

  it('is offered only where it helps', async () => {
    renderPc((await pc({ position: INSIDE })).store);
    expect(approveButton()).toBeNull();
    cleanup();
    // The QR needs a camera, which the phone approval replaces.
    renderPc((await pc({ position: INSIDE, qr: true })).store);
    expect(approveButton()).toBeTruthy();
    cleanup();
    renderPc((await pc({ workplace: null, qr: true })).store);
    expect(approveButton()).toBeNull();
    cleanup();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
    renderPc((await pc()).store);
    expect(approveButton()).toBeNull();
  });
});

describe('on the phone', () => {
  const TOKEN = 'ABCDEFGHJKLMNPQRSTUV';
  function phone(position: LocateResult, hash = `#${TOKEN}`) {
    history.replaceState(null, '', `/approve${hash}`);
    const relay = createMemoryPhoneApproval();
    const geo = createFakeGeolocation(position);
    const store = createLedgerStore({ ...createMemoryStores(), geolocation: geo, phoneApproval: relay });
    render(
      <LedgerProvider store={store}>
        <ApproveScreen onDone={() => {}} />
      </LedgerProvider>,
    );
    return { relay, geo };
  }
  const tap = () => userEvent.click(screen.getByRole('button', { name: '내 위치로 승인' }));

  it('sends the position only after a tap, and says how it went', async () => {
    const { relay, geo } = phone(INSIDE);
    expect(geo.calls).toBe(0);
    await tap();
    expect(await screen.findByText(/PC가 응답하지 않습니다/)).toBeTruthy();

    let code: string | null = 'OutsideWorkplace';
    relay.listen(TOKEN, async () => (code ? { ok: false, code } : { ok: true }), () => {});
    await tap();
    expect(await screen.findByText(/출두 구역 밖입니다/)).toBeTruthy();
    code = null;
    await tap();
    expect(await screen.findByText(/승인했습니다/)).toBeTruthy();
  });

  it('explains a refused permission and a broken link', async () => {
    phone({ ok: false, reason: 'denied' });
    await tap();
    expect(await screen.findByText('위치 권한이 필요합니다')).toBeTruthy();
    cleanup();
    phone(INSIDE, '#nope');
    expect(screen.getByText(/승인 링크가 올바르지 않습니다/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '내 위치로 승인' })).toBeNull();
  });
});
