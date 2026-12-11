import { NO_ANSWER, type ApprovalAnswer } from '@coffee/app';
import { approvalLink, newCheckInCode, parseApprovalHash, type Decision } from '@coffee/core';
import type { Translate } from '@coffee/theme';
import { useEffect, useRef, useState } from 'react';
import { useStoreApi, useT } from './context';
import { Sheet } from './primitives';
import { linkOrigin, qrModules, QrSvg, type Modules } from './qrCode';

/** Refusals worth explaining on the phone. The code comes from another device, so anything else stays generic. */
const EXPLAINED = ['LocationUncertain', 'OutsideWorkplace', 'AlreadyCheckedIn', 'NotAWorkday', 'RulesNotAdopted'] as const;

function refusal(t: Translate, code: string): string {
  if (code === NO_ANSWER) return t('approve.noAnswer');
  const known = EXPLAINED.find((c) => c === code);
  return known ? t(`error.${known}`) : t('approve.failed');
}

/**
 * On the PC: a one-time QR that a phone opens to check this PC in with the phone's position. The PC listens only
 * while the sheet is open, and every opening makes a new QR, so a photo of an old one is worthless.
 */
export function PhoneApprovalSheet({
  open,
  onOpenChange,
  onApproved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApproved: (d: Decision) => void;
}) {
  const t = useT();
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('approve.title')} description={t('approve.hint')}>
      {open && <ApprovalQr onApproved={onApproved} />}
    </Sheet>
  );
}

function ApprovalQr({ onApproved }: { onApproved: (d: Decision) => void }) {
  const t = useT();
  const api = useStoreApi();
  const [modules, setModules] = useState<Modules | null>(null);
  const [ready, setReady] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const approved = useRef(onApproved);
  approved.current = onApproved;

  useEffect(() => {
    const relay = api.phoneApproval;
    if (!relay) return;
    let cancelled = false;
    const token = newCheckInCode((b) => crypto.getRandomValues(b));
    void qrModules(approvalLink(linkOrigin(), token)).then((m) => !cancelled && setModules(m));
    const stop = relay.listen(
      token,
      async (fix) => {
        const d = await api.getState().checkInByPhone(fix);
        if (d.ok) approved.current(d);
        else if (!cancelled) setRefused(d.error.code);
        return d.ok ? { ok: true } : { ok: false, code: d.error.code };
      },
      setReady,
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [api]);

  // A QR nobody listens to would only send the phone into a timeout.
  const shown = ready ? modules : null;
  return (
    <div className="cm-stack">
      {shown && (
        <div className="cm-qr-print">
          <QrSvg modules={shown} label={t('approve.qr')} />
        </div>
      )}
      <p className={refused ? 'cm-errors' : 'cm-muted'} role="status">
        {!shown ? t('approve.connecting') : refused ? t('approve.refused', { reason: refusal(t, refused) }) : t('approve.waiting')}
      </p>
    </div>
  );
}

type PhoneState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'done' } | { kind: 'failed'; message: string };

/**
 * On the phone: opened from the PC's QR, needs no account. The position goes out only after a tap, because anyone
 * can open a link without knowing what it does.
 */
export function ApproveScreen({ onDone }: { onDone: () => void }) {
  const t = useT();
  const api = useStoreApi();
  const [token] = useState(() => parseApprovalHash(location.hash));
  const [state, setState] = useState<PhoneState>({ kind: 'idle' });
  const relay = api.phoneApproval;
  const problem = !token ? t('approve.badLink') : !relay || !api.supportsLocation ? t('approve.unsupported') : null;

  async function approve() {
    if (!token || !relay) return;
    setState({ kind: 'sending' });
    const at = await api.getState().position();
    if (!at.ok) {
      return setState({ kind: 'failed', message: t(at.reason === 'denied' ? 'checkin.locationDenied' : 'checkin.locationUnavailable') });
    }
    const answer: ApprovalAnswer = await relay.send(token, at.fix);
    setState(answer.ok ? { kind: 'done' } : { kind: 'failed', message: refusal(t, answer.code) });
  }

  return (
    <main className="cm-onboarding">
      <div className="cm-onboarding-card">
        <h1>📱 {t('approve.phoneTitle')}</h1>
        <p role="status">
          {problem ?? (state.kind === 'done' ? t('approve.done') : state.kind === 'failed' ? state.message : t('approve.phoneBody'))}
        </p>
        {!problem && state.kind !== 'done' && (
          <button
            type="button"
            className="cm-button cm-button-primary cm-button-large"
            disabled={state.kind === 'sending'}
            onClick={() => void approve()}
          >
            {t(state.kind === 'sending' ? 'approve.sending' : 'approve.send')}
          </button>
        )}
        {(problem || state.kind === 'done') && (
          <button type="button" className="cm-button" onClick={onDone}>
            {t('join.home')}
          </button>
        )}
      </div>
    </main>
  );
}
