/**
 * Phone approval (폰으로 승인): a PC on wired LAN has neither Wi-Fi nor GPS, so its browser guesses the position
 * from the IP address (off by kilometers) and the workplace check cannot pass. The PC shows a one-time QR; a phone
 * next to it opens the link and answers with its own position, which the PC then checks like its own.
 *
 * The token stands in the link's fragment, which browsers never send to a server. Both ends derive the relay
 * channel and the encryption key from it, so the relay sees neither (docs/adr/0006-phone-approval.md).
 */
import { isCheckInCode } from './checkInQr';
import { sha256Hex } from './sha256';

export const APPROVE_PATH = '/approve';

export const approvalLink = (origin: string, token: string): string => `${origin}${APPROVE_PATH}#${token}`;

/** The token in an approval link's fragment (`location.hash`), or null. */
export function parseApprovalHash(hash: string): string | null {
  const token = hash.replace(/^#/, '');
  return isCheckInCode(token) ? token : null;
}

/** Name of the relay channel. One-way from the token: whoever sees the channel cannot read or answer on it. */
export const approvalChannel = (token: string): string => `approve:${sha256Hex(`coffee-maker/approve/channel/${token}`)}`;

/** 256-bit key, lowercase hex. */
export const approvalKeyHex = (token: string): string => sha256Hex(`coffee-maker/approve/key/${token}`);
