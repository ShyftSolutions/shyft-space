/** The one rule for what a display name may hold, whoever it comes from: the page or a sign-in. */
const NAME_MAX = 24;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * A display name: no control characters, no lone halves of an emoji (the page's own cut can leave one), no line or
 * paragraph separators, no direction characters (they can reverse the text after the name), at most 24 UTF-16 units, cut only between whole characters.
 * `fallback` is the name when nothing is left.
 */
export function cleanName(n: unknown, fallback = 'Guest'): string {
  const s = String(n ?? '').replace(/[\p{Cc}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/gu, '').trim();
  let out = '';
  for (const { segment } of graphemes.segment(s)) {
    if (out.length + segment.length > NAME_MAX) break;
    out += segment;
  }
  return out.trim() || fallback;
}
