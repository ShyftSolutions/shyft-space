// Text changes to a received session description that make our voice leave the way we want. Pure text in, text out.
// A browser sends audio the way the description it received asks, so this runs on the description just before it is applied.

const OPUS = /^a=rtpmap:(\d+)\s+opus\/48000\/2\s*$/i;
const RED = /^a=rtpmap:(\d+)\s+red\/48000\/2\s*$/i;
const FMTP = /^a=fmtp:(\d+)\s(.*)$/i;

interface Slot {
  lines: string[];
  eol: string;
  /** Index of the slot's m= line. The slot runs to `end` (exclusive). */
  start: number;
  end: number;
  /** Payload numbers on the m= line, in order. */
  formats: string[];
}

/** The audio section whose a=mid is exactly `mid`, or null. */
function findAudioSlot(sdp: string, mid: string | null): Slot | null {
  if (typeof sdp !== 'string' || !mid) return null;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(eol);
  let start = -1;
  for (let i = 0; i <= lines.length; i++) {
    if (i < lines.length && !lines[i].startsWith('m=')) continue;
    if (start >= 0 && lines.slice(start, i).includes(`a=mid:${mid}`)) {
      const parts = lines[start].split(' ');
      if (parts[0] !== 'm=audio' || parts.length < 4) return null;
      return { lines, eol, start, end: i, formats: parts.slice(3).filter((f) => f !== '') };
    }
    start = i;
  }
  return null;
}

/** First payload number the slot's own lines name with this pattern, if it is also on the m= line. */
function payload(slot: Slot, pattern: RegExp): string | null {
  for (let i = slot.start + 1; i < slot.end; i++) {
    const m = pattern.exec(slot.lines[i]);
    if (m && slot.formats.includes(m[1])) return m[1];
  }
  return null;
}

/** Whether that audio section offers red (voice sent twice). False when it cannot be found or read. */
export function hasRed(sdp: string, mid: string | null): boolean {
  try {
    const slot = findAudioSlot(sdp, mid);
    return slot !== null && payload(slot, RED) !== null;
  } catch {
    return false;
  }
}

/** The fmtp parameters with usedtx=1: an existing usedtx is set to 1 where it stands, otherwise it goes last. */
function withDtx(params: string): string {
  const parts = params.split(';');
  const at = parts.findIndex((p) => p.split('=')[0].trim().toLowerCase() === 'usedtx');
  if (at < 0) return params.trim() === '' ? 'usedtx=1' : `${params.replace(/[;\s]+$/, '')};usedtx=1`;
  if (parts[at].split('=')[1]?.trim() !== '1') parts[at] = `${/^\s*/.exec(parts[at])?.[0] ?? ''}usedtx=1`;
  return parts.join(';');
}

function tune(sdp: string, mid: string | null, twice: boolean): string | null {
  const slot = findAudioSlot(sdp, mid);
  if (!slot) return null;
  const opus = payload(slot, OPUS);
  if (opus === null) return null;
  const { lines } = slot;

  // Opus first, or red first (opus right behind it) when the voice should go twice. The rest keep their order.
  const red = twice ? payload(slot, RED) : null;
  const first = red ?? opus;
  const head = lines[slot.start].split(' ').slice(0, 3);
  lines[slot.start] = [...head, first, ...slot.formats.filter((f) => f !== first)].join(' ');

  // Silence costs almost nothing: usedtx=1 on opus's own fmtp line, or a new line right after its rtpmap line.
  let rtpmap = -1;
  let fmtp = -1;
  for (let i = slot.start + 1; i < slot.end; i++) {
    if (rtpmap < 0 && OPUS.exec(lines[i])?.[1] === opus) rtpmap = i;
    if (fmtp < 0 && FMTP.exec(lines[i])?.[1] === opus) fmtp = i;
  }
  if (fmtp >= 0) {
    const m = FMTP.exec(lines[fmtp]);
    if (m) lines[fmtp] = `a=fmtp:${opus} ${withDtx(m[2])}`;
  } else if (rtpmap >= 0) {
    lines.splice(rtpmap + 1, 0, `a=fmtp:${opus} usedtx=1`);
  }
  return lines.join(slot.eol);
}

/**
 * Tune the audio section whose a=mid is `mid`: silence costs almost nothing (usedtx), and with `twice` the voice goes
 * twice (red first). Everything else stays byte for byte. If anything is missing or unreadable the text comes back unchanged.
 */
export function tuneVoice(sdp: string, mid: string | null, opts: { twice: boolean }): string {
  try {
    return tune(sdp, mid, opts.twice) ?? sdp;
  } catch {
    return sdp;
  }
}
