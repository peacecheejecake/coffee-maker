import type { GroupId, LedgerEvent } from '@coffee/core';
import { NO_ANSWER, type AssetStore, type EventStore, type GeolocationPort, type LocateResult, type MetaStore, type PhoneApprovalPort } from './ports';

/** Scripted position for tests: set `next` to what the device should report. */
export function createFakeGeolocation(
  next: LocateResult = { ok: false, reason: 'unavailable' },
): GeolocationPort & { next: LocateResult; calls: number } {
  const fake = {
    next,
    calls: 0,
    supported: () => true,
    current: async () => {
      fake.calls++;
      return fake.next;
    },
  };
  return fake;
}

/** Both ends of a phone approval in one process. */
export function createMemoryPhoneApproval(): PhoneApprovalPort & { tokens: string[] } {
  const listeners = new Map<string, Parameters<PhoneApprovalPort['listen']>[1]>();
  return {
    /** Every token ever listened on, oldest first. */
    tokens: [],
    supported: () => true,
    listen(token, onFix, onReady) {
      this.tokens.push(token);
      listeners.set(token, onFix);
      onReady(true);
      return () => void listeners.delete(token);
    },
    send: async (token, fix) => (await listeners.get(token)?.(fix)) ?? { ok: false, code: NO_ANSWER },
  };
}

export function createMemoryAssets(): AssetStore {
  const blobs = new Map<string, Blob>();
  let n = 0;
  return {
    put: async (groupId, blob) => {
      const id = `asset-${++n}`;
      blobs.set(`${groupId}/${id}`, blob);
      return id;
    },
    url: async (groupId, id) => (blobs.has(`${groupId}/${id}`) ? `memory:${groupId}/${id}` : null),
  };
}

/** Reference in-memory implementations, for tests and storage-less environments. */
export function createMemoryStores(): { events: EventStore & { all: LedgerEvent[] }; meta: MetaStore } {
  const all: LedgerEvent[] = [];
  const kv = new Map<string, unknown>();
  return {
    events: {
      all,
      load: async (groupId: GroupId) => all.filter((e) => e.groupId === groupId),
      append: async (events) => {
        for (const e of events) if (!all.some((x) => x.id === e.id)) all.push(e);
      },
      put: async (events) => {
        for (const e of events) {
          const i = all.findIndex((x) => x.id === e.id);
          if (i === -1) all.push(e);
          else all[i] = e;
        }
      },
      remove: async (ids) => {
        for (const id of ids) {
          const i = all.findIndex((x) => x.id === id);
          if (i !== -1) all.splice(i, 1);
        }
      },
    },
    meta: {
      get: async <T>(key: string) => kv.get(key) as T | undefined,
      set: async <T>(key: string, value: T) => {
        kv.set(key, value);
      },
    },
  };
}
