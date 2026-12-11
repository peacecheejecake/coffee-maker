/** Where QR links point. The native shell's own origin (capacitor://, https://localhost) means nothing to a phone camera. */
const PUBLIC_ORIGIN = 'https://coffee-maker-wheat.vercel.app';
export const linkOrigin = () =>
  typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && location.hostname !== 'localhost'
    ? location.origin
    : PUBLIC_ORIGIN;

/** Invite links: also right on a plain-http dev server, which other browsers on the machine can open. */
export const inviteOrigin = () => (typeof location !== 'undefined' && location.protocol === 'http:' ? location.origin : linkOrigin());

export type Modules = boolean[][];

export async function qrModules(text: string): Promise<Modules> {
  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** One SVG path of all dark modules: crisp at any print size. */
function modulesPath(m: Modules): string {
  let d = '';
  m.forEach((row, r) => row.forEach((dark, c) => dark && (d += `M${c} ${r}h1v1h-1z`)));
  return d;
}

/** The QR with its quiet zone. */
export function QrSvg({ modules, label }: { modules: Modules; label: string }) {
  const n = modules.length;
  return (
    <svg viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x={-4} y={-4} width={n + 8} height={n + 8} fill="#fff" />
      <path d={modulesPath(modules)} fill="#000" />
    </svg>
  );
}
