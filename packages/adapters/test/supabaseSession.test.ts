import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseRemote } from '../src/supabase';

/** Where supabase-js keeps the session by default: the adapter reads it from there too. */
const KEY = 'sb-abc-auth-token';
const HOUR = 3_600;

afterEach(() => vi.useRealTimers());

/** The real supabase-js on a device that signed in earlier; `fetch` stands in for the network. */
function device(expiresIn: number | null, fetch: typeof globalThis.fetch) {
  const items = new Map<string, string>();
  if (expiresIn !== null) {
    const expires_at = Math.floor(Date.now() / 1000) + expiresIn;
    const user = { id: 'u1', email: 'a@example.com', is_anonymous: false, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' };
    items.set(KEY, JSON.stringify({ access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: HOUR, expires_at, user }));
  }
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  const spy = vi.fn(fetch);
  const remote = createSupabaseRemote('https://abc.supabase.co', 'anon', { auth: { storage }, global: { fetch: spy } });
  return { remote, items, fetch: spy };
}
const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const refused = async () =>
  new Response(JSON.stringify({ code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
const ACCOUNT = { id: 'u1', anonymous: false, email: 'a@example.com' };

describe('the session on start-up', () => {
  it('a session that has not expired needs no network', async () => {
    const d = device(HOUR, offline);
    expect(await d.remote.account()).toEqual(ACCOUNT);
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('offline with an expired token: still signed in, without a long wait', async () => {
    vi.useFakeTimers();
    const d = device(-HOUR, offline);
    const account = d.remote.account();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await account).toEqual(ACCOUNT);
  });

  it('offline never swaps the account for an anonymous one', async () => {
    vi.useFakeTimers();
    const d = device(-HOUR, offline);
    const ensured = expect(d.remote.ensureSession()).rejects.toThrow(/could not be refreshed/);
    await vi.advanceTimersByTimeAsync(120_000);
    await ensured;
    expect(d.items.has(KEY)).toBe(true);
    expect(d.fetch.mock.calls.some(([u]) => String(u).includes('/signup'))).toBe(false);
  });

  it('a session the server refuses is signed out', async () => {
    const d = device(-HOUR, refused);
    expect(await d.remote.account()).toBeNull();
    expect(d.items.has(KEY)).toBe(false);
  });

  it('nobody signed in: no account', async () => {
    expect(await device(null, offline).remote.account()).toBeNull();
  });
});
