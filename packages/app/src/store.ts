import {
  asGroupId,
  asPlayerId,
  checkInBlocker,
  checkPlace,
  currentRuleset,
  decide,
  DEFAULT_RULESET,
  emptyState,
  evolve,
  missedDays,
  project,
  rulesetAt,
  type Command,
  type Decision,
  type DomainError,
  type GroupId,
  type GeoFix,
  type GroupMode,
  type PlaceCheck,
  type Workplace,
  type LedgerEvent,
  type LedgerState,
  type PlayerAppearance,
  type PlayerId,
} from '@coffee/core';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { canonicalOrder, mergeEvents } from './ordering';
import {
  systemClock,
  type Account,
  type AssetStore,
  type Clock,
  type EventStore,
  type GeolocationPort,
  type GroupSummary,
  type LocateFailure,
  type LocateResult,
  type MetaStore,
  type PhoneApprovalPort,
  type PlayerClaim,
  type PushPort,
  type PushResult,
  type RemoteSync,
} from './ports';
import { ulid } from './ulid';
import { deviceTimeZone, wallTime, type WallTime } from './wallClock';

export const UNDO_WINDOW_MS = 5_000;

export interface UndoOffer {
  /** Event the offer refers to, e.g. the LateRecorded just created. */
  eventId: string;
  kind: 'record' | 'proposal';
  command: Command;
  expiresAt: number;
}

export type SyncStatus = 'local' | 'offline' | 'syncing' | 'synced';

export interface Rejection {
  event: LedgerEvent;
  reason: string;
}

/** Where this device last found itself relative to today's workplace. Kept in memory only, never synced. */
export type PlaceStatus =
  | { kind: 'locating' }
  | (PlaceCheck & { accuracyMeters: number; at: number })
  | { kind: 'failed'; reason: LocateFailure; at: number };

export interface LedgerStoreState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  groupId: GroupId | null;
  /** Player this device acts as. With sync, the player claimed by the signed-in account (null while anonymous). */
  me: PlayerId | null;
  /** Canonical order: confirmed by seq, then pending. */
  events: LedgerEvent[];
  ledger: LedgerState;
  undo: UndoOffer | null;
  loadError?: string;
  /** 'local' when no remote is configured. */
  sync: SyncStatus;
  inviteCode: string | null;
  /** Events from other devices since the UI last drained them (for toasts and, later, animations). */
  remoteFeed: LedgerEvent[];
  /** Local events the server refused (e.g. a vote after the deadline); removed from the ledger. */
  rejections: Rejection[];
  /** The signed-in (or anonymous) account; null without a remote or before the first session. */
  account: Account | null;
  /** Null until located, and whenever today's rules set no workplace. */
  place: PlaceStatus | null;
  /** This device checks in by itself when the app is opened inside the workplace (per group, opt-in). */
  autoCheckIn: boolean;
}

export interface LedgerActions {
  /** Loads the active group from storage. */
  init(): Promise<void>;
  /** `mode` defaults to attendance (ADR 0002). */
  createGroup(input: { ownerName: string; appearance: PlayerAppearance; timeZone?: string; mode?: GroupMode }): Promise<Decision>;
  /** Replays prepared events into a fresh, local-only group (demo / import). */
  importGroup(groupId: GroupId, me: PlayerId, events: LedgerEvent[]): Promise<void>;
  /** Joins a shared group by invite code and downloads its ledger. Needs a remote. */
  joinByInvite(code: string): Promise<void>;
  /**
   * Opens a shared group from an invite link without joining it: a member continues as their player, anyone
   * else watches read-only (me stays null) until they claim or register a player.
   */
  openInvite(code: string): Promise<void>;
  /** Players of the active group already bound to an account. */
  claims(): Promise<PlayerClaim[]>;
  /** Joins the active group (if not yet a member) and binds this account to an existing player. */
  claim(playerId: PlayerId): Promise<void>;
  /** Joins the active group (if not yet a member) and creates a new player for this account. */
  registerSelf(name: string, appearance: PlayerAppearance): Promise<Decision>;
  /** Groups of the current account (server). */
  myGroups(): Promise<GroupSummary[]>;
  /** Makes one of the account's groups the active one. */
  openGroup(group: GroupSummary): Promise<void>;
  /** Leaves the active group's screen (back to the group list); nothing is deleted. */
  closeGroup(): Promise<void>;
  /** Re-reads the session; after an account switch, re-resolves who this account is in the active group. */
  refreshAccount(): Promise<void>;
  /** Starts a Google sign-in redirect that comes back to `returnTo`. */
  signIn(returnTo: string): Promise<void>;
  signOut(): Promise<void>;
  dispatch(cmd: Command): Promise<Decision>;
  /** Local-only groups: pick who uses this device. Shared groups bind it via claim(). */
  setMe(id: PlayerId): Promise<void>;
  undoLast(): Promise<Decision | undefined>;
  dismissUndo(): void;
  /** Current wall-clock time in the group's timezone. */
  wallNow(): WallTime;
  /** Current instant from the store's clock. UI time windows must use this, not `new Date()`. */
  nowIso(): string;
  /**
   * Attendance mode: records work days that ended without a check-in. Waits until the ledger is in sync so a
   * stale device does not charge days that others already settled. Safe to call often.
   */
  settleAttendance(): Promise<void>;
  /** The device position as is, for picking a workplace. Not compared with anything, not kept. */
  position(): Promise<LocateResult>;
  /** Today's workplace in the rules, if any (attendance mode only). */
  workplaceToday(): Workplace | undefined;
  /** Reads the position once and compares it with today's workplace. Null when there is nothing to compare. */
  locate(): Promise<PlaceStatus | null>;
  /** Whether today's rules ask for the check-in QR (attendance mode only). */
  qrRequiredToday(): boolean;
  /**
   * Checks the device user in, with a fresh position when the rules set a workplace and `qrCode` (the scanned
   * code) when they ask for the QR.
   */
  checkIn(qrCode?: string): Promise<Decision>;
  /** Checks the device user in with the position of a phone that approved it (ADR 0006). */
  checkInByPhone(fix: GeoFix): Promise<Decision>;
  /** Turning it on asks for location permission first; resolves to the resulting setting. */
  setAutoCheckIn(on: boolean): Promise<boolean>;
  /**
   * Foreground auto check-in: when enabled, due today and inside the workplace, checks in. Null when nothing was
   * attempted or the device is not inside (silently: the UI calls this on every app open). Never runs when the rules
   * ask for the QR: that needs someone to scan it.
   */
  tryAutoCheckIn(): Promise<Decision | null>;

  // ── used by the sync engine ──
  applyRemote(events: LedgerEvent[]): Promise<void>;
  confirm(results: PushResult[]): Promise<void>;
  setSync(status: SyncStatus): void;
  drainRemoteFeed(): LedgerEvent[];
  drainRejections(): Rejection[];

  /** Stores an evidence photo for the active group. Null when photos are unsupported. */
  putEvidence(blob: Blob): Promise<string | null>;
  evidenceUrl(assetId: string): Promise<string | null>;

  /** Whether this device currently receives notifications for the group. */
  notificationsEnabled(): Promise<boolean>;
  setNotifications(on: boolean): Promise<boolean>;
}

export type LedgerStore = StoreApi<LedgerStoreState & LedgerActions> & {
  remote: RemoteSync | null;
  /** True when evidence photos can be stored. */
  supportsEvidence: boolean;
  /** True when this build can deliver notifications (remote + push configured + browser support). */
  supportsPush: boolean;
  /** True when the device can report its position. */
  supportsLocation: boolean;
  /** Approving a PC's check-in from a phone; null without a remote to carry it. */
  phoneApproval: PhoneApprovalPort | null;
  /** Makes sure a group created offline exists on the server. False for local-only groups. */
  ensureRegistered(): Promise<boolean>;
};

export interface LedgerStoreDeps {
  events: EventStore;
  meta: MetaStore;
  /** Omit for a local-only app. */
  remote?: RemoteSync | null;
  /** Evidence photo storage; without it photos are not offered. */
  assets?: AssetStore | null;
  /** Web push; only meaningful together with a remote. */
  push?: PushPort | null;
  /** Device position, for the workplace check (attendance mode). */
  geolocation?: GeolocationPort | null;
  /** Carries phone approvals for PCs that cannot locate themselves; only meaningful together with a remote. */
  phoneApproval?: PhoneApprovalPort | null;
  clock?: Clock;
  newId?: () => string;
}

const META = {
  group: 'activeGroup',
  /** Account the device state below belongs to; a different one after sign-in means `me` must be re-resolved. */
  account: 'account',
  me: (g: GroupId) => `me:${g}`,
  invite: (g: GroupId) => `invite:${g}`,
  /** Set once the group exists on the server (a group created offline is registered later). */
  registered: (g: GroupId) => `registered:${g}`,
  shared: (g: GroupId) => `shared:${g}`,
  autoCheckIn: (g: GroupId) => `autoCheckIn:${g}`,
} as const;

const fail = (code: DomainError['code'], message: string, detail?: Record<string, unknown>): Decision => ({
  ok: false,
  error: detail ? { code, message, detail } : { code, message },
});

export function createLedgerStore({
  events: eventStore,
  meta,
  remote = null,
  assets = null,
  push = null,
  geolocation = null,
  phoneApproval = null,
  clock = systemClock,
  newId = () => ulid(clock.now().getTime()),
}: LedgerStoreDeps): LedgerStore {
  let autoBusy = false;
  // Commands run strictly one after another so the log order matches the order of user actions.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const store = createStore<LedgerStoreState & LedgerActions>()((set, get) => {
    const timeZone = () => currentRuleset(get().ledger).timezone;

    const run = async (cmd: Command, actorId: PlayerId, groupId: GroupId): Promise<Decision> => {
      const now = clock.now();
      const decision = decide(get().ledger, cmd, {
        groupId,
        actorId,
        now: now.toISOString(),
        today: wallTime(now, timeZone()).workDate,
        newId,
      });
      if (!decision.ok || decision.value.length === 0) return decision;
      await eventStore.append(decision.value);
      // New local events are pending, so they go last; state can be extended incrementally.
      set((s) => ({ events: [...s.events, ...decision.value], ledger: decision.value.reduce(evolve, s.ledger) }));
      return decision;
    };

    const undoOfferFor = (cmd: Command, produced: LedgerEvent[]): UndoOffer | null => {
      const first = produced[0];
      const expiresAt = clock.now().getTime() + UNDO_WINDOW_MS;
      if (cmd.type === 'RecordArrival' && first?.type === 'LateRecorded') {
        return { eventId: first.id, kind: 'record', command: { type: 'RetractLate', targetId: first.id }, expiresAt };
      }
      if (cmd.type === 'ProposeWaive' && first?.type === 'WaiveProposed') {
        return { eventId: first.id, kind: 'proposal', command: { type: 'WithdrawWaive', proposalId: first.id }, expiresAt };
      }
      // A motion that passed on the spot (nobody else had to agree) has nothing left to withdraw.
      if (cmd.type === 'ProposeMotion' && first?.type === 'MotionProposed' && get().ledger.motions[first.id]?.status === 'open') {
        return { eventId: first.id, kind: 'proposal', command: { type: 'WithdrawMotion', motionId: first.id }, expiresAt };
      }
      return null;
    };

    const loadGroup = async (groupId: GroupId) => {
      const events = canonicalOrder(await eventStore.load(groupId));
      const me = (await meta.get<PlayerId>(META.me(groupId))) ?? null;
      const inviteCode = (await meta.get<string>(META.invite(groupId))) ?? null;
      const shared = (await meta.get<boolean>(META.shared(groupId))) ?? false;
      const autoCheckIn = (await meta.get<boolean>(META.autoCheckIn(groupId))) ?? false;
      set({
        autoCheckIn,
        place: null,
        groupId,
        me,
        events,
        ledger: project(events),
        inviteCode,
        undo: null,
        sync: remote && shared ? 'syncing' : 'local',
      });
    };

    return {
      status: 'idle',
      groupId: null,
      me: null,
      events: [],
      ledger: emptyState(),
      undo: null,
      sync: 'local',
      inviteCode: null,
      remoteFeed: [],
      rejections: [],
      account: null,
      place: null,
      autoCheckIn: false,

      async init() {
        set({ status: 'loading' });
        try {
          const groupId = await meta.get<GroupId>(META.group);
          if (groupId) await loadGroup(groupId);
          if (remote) await get().refreshAccount();
          set({ status: 'ready' });
        } catch (e) {
          set({ status: 'error', loadError: e instanceof Error ? e.message : String(e) });
        }
      },

      createGroup: ({ ownerName, appearance, timeZone: tz, mode: initialMode = 'attendance' }) =>
        serial(async () => {
          const groupId = asGroupId(newId());
          const me = asPlayerId(newId());
          set({ events: [], ledger: emptyState(), undo: null, inviteCode: null });
          const added = await run({ type: 'AddPlayer', id: me, name: ownerName, appearance }, me, groupId);
          if (!added.ok) return added;
          const rules = await run(
            { type: 'ChangeRuleset', ruleset: { ...DEFAULT_RULESET, timezone: tz ?? deviceTimeZone() } },
            me,
            groupId,
          );
          // Without a ModeChanged event a ledger reads as shared, so only attendance needs one.
          const mode: Decision =
            initialMode === 'attendance'
              ? await run({ type: 'ChangeMode', mode: 'attendance' }, me, groupId)
              : { ok: true, value: [] };
          await meta.set(META.group, groupId);
          await meta.set(META.me(groupId), me);
          // The group appears only once it is stored: a reload right after creating it must not lose it.
          set({ groupId, me });
          if (remote) {
            await meta.set(META.shared(groupId), true);
            set({ sync: 'syncing' });
            // Registration is retried by the sync engine if we are offline now.
            await registerGroup(groupId, me, ownerName).catch(() => set({ sync: 'offline' }));
          }
          if (!rules.ok) return rules;
          if (!mode.ok) return mode;
          return { ok: true, value: [...added.value, ...rules.value, ...mode.value] };
        }),

      importGroup: (groupId, me, events) =>
        serial(async () => {
          await eventStore.append(events);
          await meta.set(META.group, groupId);
          await meta.set(META.me(groupId), me);
          await loadGroup(groupId);
        }),

      joinByInvite: (code) =>
        serial(async () => {
          if (!remote) throw new Error('Sync is not configured');
          await remote.ensureSession();
          const { groupId, playerId } = await remote.joinGroup(code);
          await meta.set(META.group, groupId);
          await meta.set(META.shared(groupId), true);
          await meta.set(META.registered(groupId), true);
          if (playerId) await meta.set(META.me(groupId), playerId);
          const pulled = await remote.pull(groupId, 0);
          await eventStore.put(pulled);
          await loadGroup(groupId);
          set({ inviteCode: code.toUpperCase() });
          await meta.set(META.invite(groupId), code.toUpperCase());
        }),

      openInvite: (code) =>
        serial(async () => {
          if (!remote) throw new Error('Sync is not configured');
          // Watching needs a session too; without a sign-in it is an anonymous one.
          await remote.ensureSession();
          const { groupId, playerId } = await remote.viewGroup(code);
          await meta.set(META.group, groupId);
          await meta.set(META.shared(groupId), true);
          await meta.set(META.registered(groupId), true);
          await meta.set(META.invite(groupId), code.toUpperCase());
          await meta.set(META.me(groupId), playerId);
          await eventStore.put(await remote.pull(groupId, 0));
          await loadGroup(groupId);
          const account = await remote.account();
          if (account) await meta.set(META.account, account.id);
          set({ account, ...(account?.anonymous && { me: null }) });
        }),

      async claims() {
        const { groupId } = get();
        if (!remote || !groupId) return [];
        return remote.claimedPlayers(groupId);
      },

      async claim(playerId) {
        const { groupId } = get();
        if (!remote || !groupId) return;
        await joinActive();
        await remote.claimPlayer(groupId, playerId);
        await meta.set(META.me(groupId), playerId);
        set({ me: playerId });
        // Someone else added this player; from now on it is used by its own account (attendance, motions).
        if (!get().ledger.acted[playerId]) await serial(() => run({ type: 'ClaimSelf' }, playerId, groupId));
      },

      async registerSelf(name, appearance) {
        const { groupId } = get();
        if (!remote || !groupId) return fail('NotPermitted', 'Sync is not configured');
        const id = asPlayerId(newId());
        await joinActive();
        await remote.claimPlayer(groupId, id);
        await meta.set(META.me(groupId), id);
        set({ me: id });
        return serial(() => run({ type: 'AddPlayer', id, name, appearance }, id, groupId));
      },

      async myGroups() {
        if (!remote) return [];
        return remote.myGroups();
      },

      openGroup: (group) =>
        serial(async () => {
          const { groupId } = group;
          await meta.set(META.group, groupId);
          await meta.set(META.shared(groupId), true);
          await meta.set(META.registered(groupId), true);
          await meta.set(META.invite(groupId), group.inviteCode);
          await meta.set(META.me(groupId), group.playerId);
          // Best effort: the sync engine pulls anyway once the group is active.
          const local = await eventStore.load(groupId);
          if (remote && local.length === 0) await eventStore.put(await remote.pull(groupId, 0)).catch(() => undefined);
          await loadGroup(groupId);
        }),

      closeGroup: () =>
        serial(async () => {
          await meta.set(META.group, null);
          set({ groupId: null, me: null, events: [], ledger: emptyState(), inviteCode: null, undo: null, sync: 'local', place: null });
        }),

      async refreshAccount() {
        if (!remote) return;
        const account = await remote.account();
        set({ account });
        if (!account) return;
        const previous = await meta.get<string>(META.account);
        await meta.set(META.account, account.id);
        // Taking part needs Google: a session left anonymous (e.g. from before that) only watches, keeping
        // its player on the server for a signed-in account to take over.
        if (account.anonymous) return void set({ me: null, undo: null });
        if (previous === undefined || previous === account.id) return;
        // Signed in as someone else (e.g. back from Google): who are we in the open group now?
        const { groupId, inviteCode } = get();
        if (!groupId) return;
        if (!inviteCode) return void (await get().closeGroup());
        try {
          const { playerId } = await remote.viewGroup(inviteCode);
          await meta.set(META.me(groupId), playerId);
          set({ me: playerId, undo: null });
        } catch {
          await get().closeGroup();
        }
      },

      async signIn(returnTo) {
        await remote?.signIn('google', returnTo);
      },

      async signOut() {
        if (!remote) return;
        await remote.signOut();
        await get().closeGroup();
        set({ account: null });
      },

      dispatch: (cmd) =>
        serial(async () => {
          const { groupId, me } = get();
          if (!groupId || !me) return fail('NotPermitted', 'No active group or user on this device');
          const decision = await run(cmd, me, groupId);
          if (decision.ok && decision.value.length > 0) {
            const offer = undoOfferFor(cmd, decision.value);
            if (offer) set({ undo: offer });
          }
          return decision;
        }),

      async setMe(id) {
        const { groupId } = get();
        if (!groupId) return;
        await meta.set(META.me(groupId), id);
        set({ me: id, undo: null });
      },

      async undoLast() {
        const offer = get().undo;
        set({ undo: null });
        if (!offer || clock.now().getTime() > offer.expiresAt) return undefined;
        return get().dispatch(offer.command);
      },

      dismissUndo() {
        set({ undo: null });
      },

      wallNow: () => wallTime(clock.now(), timeZone()),
      nowIso: () => clock.now().toISOString(),

      async settleAttendance() {
        const { groupId, me, sync, ledger } = get();
        if (!groupId || !me || (sync !== 'local' && sync !== 'synced')) return;
        // Members who claimed their player before attendance existed have never acted in the ledger; until they
        // do they are neither judged nor asked to vote, so mark them as soon as their device is in sync.
        if (ledger.mode === 'attendance' && ledger.players[me] && !ledger.acted[me]) {
          await serial(() => run({ type: 'ClaimSelf' }, me, groupId));
        }
        if (missedDays(ledger, clock.now().toISOString()).length === 0) return;
        await serial(() => run({ type: 'SettleAttendance' }, me, groupId));
      },

      position: () => (geolocation ? geolocation.current() : Promise.resolve({ ok: false, reason: 'unsupported' })),

      workplaceToday() {
        const { ledger } = get();
        if (ledger.mode !== 'attendance') return undefined;
        return rulesetAt(ledger, get().wallNow().workDate).workplace;
      },

      locate: async () => (await readPlace())?.place ?? null,

      qrRequiredToday() {
        const { ledger } = get();
        return ledger.mode === 'attendance' && !!rulesetAt(ledger, get().wallNow().workDate).checkInQr;
      },

      async checkIn(qrCode) {
        const qr = qrCode === undefined ? {} : { qrCode };
        if (!get().workplaceToday()) return get().dispatch({ type: 'CheckIn', ...qr });
        return checkInAt(await readPlace(), qr);
      },

      checkInByPhone: (position) => get().dispatch({ type: 'CheckIn', position, phoneApproved: true }),

      async setAutoCheckIn(on) {
        const { groupId } = get();
        if (!groupId) return false;
        // Asking now shows the permission prompt while the user is looking at the switch, not on some later open.
        if (on && (!geolocation?.supported() || (await geolocation.current()).ok === false)) on = false;
        await meta.set(META.autoCheckIn(groupId), on);
        set({ autoCheckIn: on });
        return on;
      },

      async tryAutoCheckIn() {
        const { groupId, me, sync, ledger, autoCheckIn } = get();
        if (!autoCheckIn || !groupId || !me || autoBusy) return null;
        // Like settling: a stale device might not know about a check-in from this account's other device yet.
        if (sync !== 'local' && sync !== 'synced') return null;
        if (!get().workplaceToday() || get().qrRequiredToday()) return null;
        if (checkInBlocker(ledger, me, get().wallNow().workDate) !== null) return null;
        autoBusy = true;
        try {
          const read = await readPlace();
          if (read?.place.kind !== 'inside') return null;
          const d = await checkInAt(read);
          return d.ok ? d : null;
        } finally {
          autoBusy = false;
        }
      },

      applyRemote: (incoming) =>
        serial(async () => {
          const { groupId, events, me } = get();
          const relevant = incoming.filter((e) => e.groupId === groupId);
          if (relevant.length === 0) return;
          const merged = mergeEvents(events, relevant);
          if (merged.added.length === 0 && merged.updated.length === 0) return;
          await eventStore.put([...merged.added, ...merged.updated]);
          const fromOthers = merged.added.filter((e) => e.actorId !== me);
          set((s) => ({
            events: merged.events,
            ledger: project(merged.events),
            remoteFeed: [...s.remoteFeed, ...fromOthers],
          }));
        }),

      confirm: (results) =>
        serial(async () => {
          const byId = new Map<string, LedgerEvent>(get().events.map((e) => [e.id, e]));
          const accepted: LedgerEvent[] = [];
          const rejected: Rejection[] = [];
          for (const r of results) {
            const e = byId.get(r.id);
            if (!e || e.seq !== undefined) continue;
            if (r.error || r.seq === undefined) rejected.push({ event: e, reason: r.error ?? 'unknown' });
            else accepted.push({ ...e, seq: r.seq, ...(r.serverAt && { serverAt: r.serverAt }) });
          }
          if (accepted.length === 0 && rejected.length === 0) return;
          await eventStore.put(accepted);
          await eventStore.remove(rejected.map((r) => r.event.id));
          const dropped = new Set(rejected.map((r) => r.event.id));
          const merged = mergeEvents(
            get().events.filter((e) => !dropped.has(e.id)),
            accepted,
          );
          set((s) => ({
            events: merged.events,
            ledger: project(merged.events),
            rejections: [...s.rejections, ...rejected],
          }));
        }),

      setSync(sync) {
        if (get().sync === sync) return;
        set({ sync });
        if (sync === 'synced') void get().settleAttendance();
      },

      drainRemoteFeed() {
        const feed = get().remoteFeed;
        if (feed.length) set({ remoteFeed: [] });
        return feed;
      },

      async putEvidence(blob) {
        const { groupId } = get();
        return assets && groupId ? assets.put(groupId, blob) : null;
      },

      async evidenceUrl(assetId) {
        const { groupId } = get();
        return assets && groupId ? assets.url(groupId, assetId) : null;
      },

      async notificationsEnabled() {
        return !!(push?.supported() && push.permission() === 'granted' && (await push.current()));
      },

      async setNotifications(on) {
        const { groupId } = get();
        if (!remote || !push?.supported() || !groupId) return false;
        if (!on) {
          const gone = await push.unsubscribe();
          if (gone?.kind === 'web') await remote.deletePushSubscription(gone.endpoint);
          if (gone?.kind === 'native') await remote.deleteNativePushToken(gone.token);
          return false;
        }
        const reg = await push.subscribe();
        if (!reg) return false;
        await remote.ensureSession();
        if (reg.kind === 'web') await remote.savePushSubscription(groupId, { endpoint: reg.endpoint, keys: reg.keys });
        else await remote.saveNativePushToken(groupId, reg.token, reg.platform);
        return true;
      },

      drainRejections() {
        const r = get().rejections;
        if (r.length) set({ rejections: [] });
        return r;
      },
    };
  });

  /**
   * One position reading compared with today's workplace; the status goes to the UI, the fix only to the caller
   * (and from there to `decide`), so no position outlives the check-in it was read for.
   */
  async function readPlace(): Promise<{ place: PlaceStatus; fix: GeoFix | null } | null> {
    const workplace = store.getState().workplaceToday();
    if (!workplace || !geolocation) {
      store.setState({ place: null });
      return null;
    }
    if (!store.getState().place) store.setState({ place: { kind: 'locating' } });
    const r = await geolocation.current();
    const at = clock.now().getTime();
    const place: PlaceStatus = r.ok
      ? { ...checkPlace(workplace, r.fix), accuracyMeters: r.fix.accuracyMeters, at }
      : { kind: 'failed', reason: r.reason, at };
    store.setState({ place });
    return { place, fix: r.ok ? r.fix : null };
  }

  function checkInAt(read: { place: PlaceStatus; fix: GeoFix | null } | null, qr: { qrCode?: string } = {}): Promise<Decision> {
    if (!read?.fix) {
      const reason = read?.place.kind === 'failed' ? read.place.reason : 'unsupported';
      return Promise.resolve(fail('LocationRequired', `No position: ${reason}`, { reason }));
    }
    return store.getState().dispatch({ type: 'CheckIn', position: read.fix, ...qr });
  }

  /** Participating needs membership; viewers become members here. */
  async function joinActive() {
    const { inviteCode } = store.getState();
    if (remote && inviteCode) await remote.joinGroup(inviteCode);
  }

  async function registerGroup(groupId: GroupId, me: PlayerId, name: string) {
    if (!remote) return;
    await remote.ensureSession();
    const { inviteCode } = await remote.createGroup({ groupId, playerId: me, name });
    await meta.set(META.registered(groupId), true);
    await meta.set(META.invite(groupId), inviteCode);
    store.setState({ inviteCode });
  }

  /** For the sync engine: make sure a group created offline exists on the server before pushing. */
  const ensureRegistered = async () => {
    const { groupId, me, ledger } = store.getState();
    if (!remote || !groupId) return false;
    if (!(await meta.get<boolean>(META.shared(groupId)))) return false;
    // A viewer (no player yet) still syncs: pull and live updates, nothing to push.
    if (await meta.get<boolean>(META.registered(groupId))) return true;
    if (!me) return false;
    await registerGroup(groupId, me, ledger.players[me]?.name ?? '');
    return true;
  };

  return Object.assign(store, {
    remote,
    supportsEvidence: assets !== null,
    supportsPush: remote !== null && !!push?.supported(),
    supportsLocation: !!geolocation?.supported(),
    phoneApproval: phoneApproval?.supported() ? phoneApproval : null,
    ensureRegistered,
  });
}
