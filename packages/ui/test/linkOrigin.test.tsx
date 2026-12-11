import { afterEach, describe, expect, it, vi } from 'vitest';
import { inviteOrigin, linkOrigin } from '../src/qrCode';

afterEach(() => vi.unstubAllGlobals());
const on = (href: string) => {
  const { protocol, hostname, host } = new URL(href);
  vi.stubGlobal('location', { protocol, hostname, origin: `${protocol}//${host}` });
};

describe('links for other devices', () => {
  it.each(['capacitor://localhost/', 'https://localhost/'])('the native shell (%s) hands out the public address', (href) => {
    on(href);
    expect(inviteOrigin()).toBe('https://coffee-maker-wheat.vercel.app');
    expect(linkOrigin()).toBe('https://coffee-maker-wheat.vercel.app');
  });

  it('a web page hands out its own address, invites even on a dev server', () => {
    on('https://example.com/');
    expect(inviteOrigin()).toBe('https://example.com');
    on('http://localhost:5173/');
    expect(inviteOrigin()).toBe('http://localhost:5173');
  });
});
