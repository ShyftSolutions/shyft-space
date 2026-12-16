// The parts of tools/bots.ts that decide things from its settings, kept apart so tests can run them: how the bots
// sign in when the office is behind a company portal, and what to say when they cannot. Nothing here prints a
// credential; every message names the setting, never its value.

/** The two settings that carry the bots' credential. They are read from the environment only: a command line shows in the process list. */
export const TOKEN_VARIABLE = 'OFFICE_BOTS_TOKEN';
export const COOKIE_VARIABLE = 'OFFICE_BOTS_COOKIE';

export type Env = Record<string, string | undefined>;

/** What the bots send on every connection when the office is behind a portal. */
export interface PortalAccess {
  /** Which setting it came from. */
  via: 'token' | 'cookie';
  /** `Authorization: Bearer <token>` or `Cookie: <cookie>`, plus `Origin`. */
  headers: Record<string, string>;
}

const CONTROL = /[\u0000-\u001f\u007f]/;

/** The Origin a page at this socket address would send: `ws` is `http`, `wss` is `https`. */
export function originOfSocketUrl(url: string): string | { error: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: '--url is not a valid address (use ws://host:port/ws or wss://host/apps/<slug>/ws).' };
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return { error: '--url must start with ws:// or wss://.' };
  return `${parsed.protocol === 'wss:' ? 'https:' : 'http:'}//${parsed.host}`;
}

/**
 * The credential in the environment, if any. `undefined` = neither is set (the bots behave as they always did).
 * Both set, a value with a control character, or a credential without `--url` is one error line.
 */
export function portalAccess(env: Env, url: string | undefined): PortalAccess | { error: string } | undefined {
  const token = (env[TOKEN_VARIABLE] ?? '').trim();
  const cookie = (env[COOKIE_VARIABLE] ?? '').trim();
  if (!token && !cookie) return undefined;
  if (token && cookie) return { error: `Both ${TOKEN_VARIABLE} and ${COOKIE_VARIABLE} are set: set only one.` };
  const name = token ? TOKEN_VARIABLE : COOKIE_VARIABLE;
  if (CONTROL.test(token || cookie)) return { error: `${name} has a line break or another control character in it.` };
  if (url === undefined) return { error: `${name} is for an office you reach with --url: the bots' own office has no sign-in.` };
  const origin = originOfSocketUrl(url);
  if (typeof origin !== 'string') return origin;
  return token
    ? { via: 'token', headers: { Authorization: `Bearer ${token}`, Origin: origin } }
    : { via: 'cookie', headers: { Cookie: cookie, Origin: origin } };
}

/**
 * Behind a portal every bot is the same person: one name, one member id. A pet belongs to a member and a door check
 * depends on who is in the room, so those two runs would measure something else. One line saying why, or undefined.
 */
export function portalRefusal(opts: { pets: boolean; door: boolean }): string | undefined {
  if (opts.pets) return '--pets does not work through a portal: every bot is the same person, and a person has one pet.';
  if (opts.door) return '--door does not work through a portal: every bot is the same person, so they could not be told apart in the room.';
  return undefined;
}

/** What `ws` says when the upgrade is answered with an ordinary HTTP status, e.g. `Unexpected server response: 429`. */
export const refusalStatus = (message: string): number | undefined => {
  const m = /Unexpected server response: (\d{3})/.exec(message);
  return m ? Number(m[1]) : undefined;
};

/** The line for a bot a portal's office would not take (the answer to its upgrade was an ordinary HTTP status). `n` counts from 1. */
export function refusalLine(status: number, n: number): string {
  if (status === 429) {
    return (
      `Bot ${n} was refused (429): behind a portal every bot is the same person, and MAX_SOCKETS_PER_ADDRESS ` +
      `(100 by default) counts all of them as one. Use fewer bots, or raise that setting on a throwaway office.`
    );
  }
  if (status === 401 || status === 403) {
    return `Bot ${n} was refused (${status}): the portal did not accept the credential in ${TOKEN_VARIABLE} or ${COOKIE_VARIABLE} (ended, or not for this office).`;
  }
  if (status >= 500) {
    return (
      `Bot ${n} was refused: the portal answered ${status}. A portal may show the office's own refusal that way: ` +
      `check the office's log for "MAX_SOCKETS_PER_ADDRESS" (it counts all bots as one person).`
    );
  }
  return `Bot ${n} was refused: the office answered ${status}.`;
}

/** The line for a socket that opened and was closed at once with a sign-in code (behind a portal, how a refusal looks). */
export function closedLine(code: number, n: number): string {
  if (code === 4401) return `Bot ${n} was signed out at once (4401): the portal did not accept the credential in ${TOKEN_VARIABLE} or ${COOKIE_VARIABLE} (ended, or not for this office).`;
  if (code === 4403) return `Bot ${n} was turned away (4403): that account has no access to the office.`;
  return `Bot ${n} was closed before it joined (code ${code}).`;
}

/** The help text: also the top of the file's comment in short. */
export const HELP = `Load check for the office: headless players join, walk to group spots and are checked for the right links.

  npm run bots -- --count 25 --groups 5x5 [--pets] [--door <roomId>] [--url ws://host:3001/ws --admin <token>]

Without --url the tool starts its own office (and also times the link recompute against the 20 ms budget).

Behind a company portal:
  OFFICE_BOTS_TOKEN=<token>   npm run bots -- --url wss://host/apps/<slug>/ws --count 25 --groups 5x5
  OFFICE_BOTS_COOKIE='<name>=<value>'  ...same...
  The credential comes from the environment only (a command line shows in the process list). Set one of the two, not
  both. It is sent as "Authorization: Bearer <token>" or as the Cookie header; Origin is the address's own origin
  (https for wss). The tool never prints either value.
  Every bot is then the same person: one name and one member id taken from the account, though they still count as
  separate players and link by player. The office counts all of them as ONE person for its per-person socket limit
  (MAX_SOCKETS_PER_ADDRESS, 100 by default), so --count above that is refused with a 429 (a portal may show it as a 502).
  --pets and --door do not work in this mode and are refused.
`;
