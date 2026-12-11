import { NO_ANSWER, type ApprovalAnswer, type PhoneApprovalPort } from '@coffee/app';
import { approvalChannel, approvalKeyHex, isGeoFix } from '@coffee/core';
import type { SupabaseClient } from '@supabase/supabase-js';

/** The PC only has to run a local check; past this it is closed, asleep or offline. */
const ANSWER_TIMEOUT_MS = 12_000;

interface Sealed {
  iv: string;
  data: string;
}

const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** AES-GCM with the key both ends derive from the QR's token. `kind` is authenticated, so messages cannot swap roles. */
function sealer(token: string) {
  const raw = Uint8Array.from(approvalKeyHex(token).match(/../g)!, (h) => parseInt(h, 16));
  const key = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const aad = (kind: string) => new TextEncoder().encode(kind);
  return {
    async seal(kind: string, value: unknown): Promise<Sealed> {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = new TextEncoder().encode(JSON.stringify(value));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(kind) }, await key, plain);
      return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    },
    /** Null for anything not sealed with this token. */
    async open(kind: string, sealed: unknown): Promise<unknown> {
      try {
        const { iv, data } = sealed as Sealed;
        const params = { name: 'AES-GCM', iv: fromBase64(iv), additionalData: aad(kind) };
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(params, await key, fromBase64(data))));
      } catch {
        return null;
      }
    },
  };
}

/**
 * PhoneApprovalPort over Supabase Realtime broadcast: messages pass through without being stored, and the anon key
 * is enough, so the phone needs no account. Positions and answers are encrypted end to end.
 */
export function createSupabasePhoneApproval(client: SupabaseClient, answerTimeoutMs = ANSWER_TIMEOUT_MS): PhoneApprovalPort {
  const open = (token: string) => client.channel(approvalChannel(token), { config: { broadcast: { ack: true } } });

  return {
    // WebCrypto exists only on https (and localhost).
    supported: () => typeof crypto !== 'undefined' && !!crypto.subtle,

    listen(token, onFix, onReady) {
      const box = sealer(token);
      const channel = open(token);
      let stopped = false;
      // One at a time, so two phones cannot both be told they checked the PC in.
      let work: Promise<void> = Promise.resolve();
      const handle = async (payload: unknown) => {
        const msg = (await box.open('fix', payload)) as { id?: unknown; fix?: unknown } | null;
        if (stopped || !msg || typeof msg.id !== 'string' || !isGeoFix(msg.fix)) return;
        const answer = await onFix(msg.fix);
        await channel.send({ type: 'broadcast', event: 'answer', payload: await box.seal('answer', { id: msg.id, answer }) });
      };
      channel
        .on('broadcast', { event: 'fix' }, ({ payload }) => {
          work = work.then(() => handle(payload)).catch(() => undefined);
        })
        .subscribe((status) => !stopped && onReady(status === 'SUBSCRIBED'));
      return () => {
        stopped = true;
        // Checking in usually closes the QR; the phone should still hear about it.
        void work.then(() => client.removeChannel(channel));
      };
    },

    send(token, fix) {
      const box = sealer(token);
      const channel = open(token);
      const id = crypto.randomUUID();
      return new Promise<ApprovalAnswer>((resolve) => {
        const finish = (answer: ApprovalAnswer) => {
          clearTimeout(timer);
          resolve(answer);
          void client.removeChannel(channel);
        };
        const timer = setTimeout(() => finish({ ok: false, code: NO_ANSWER }), answerTimeoutMs);
        let sent = false;
        channel
          .on('broadcast', { event: 'answer' }, ({ payload }) => {
            void box.open('answer', payload).then((msg) => {
              const m = msg as { id?: unknown; answer?: ApprovalAnswer } | null;
              if (m?.id !== id || !m.answer) return;
              finish(m.answer.ok === true ? { ok: true } : { ok: false, code: String(m.answer.code) });
            });
          })
          .subscribe((status) => {
            if (status !== 'SUBSCRIBED' || sent) return;
            sent = true;
            void box.seal('fix', { id, fix }).then((payload) => channel.send({ type: 'broadcast', event: 'fix', payload }));
          });
      });
    },
  };
}
