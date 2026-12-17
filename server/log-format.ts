/**
 * What the server writes to its log about itself and the people in the office. One line per event, never a secret
 * (ADMIN_TOKEN, TURN_USER, TURN_PASS, TURN_SECRET, ITEM_AI_KEY), never chat text; display names only when LOG_NAMES is on.
 */
import type { Config } from './config';
import type { StartOffice } from './layout-store';

/** A value from the environment shown in a log line: control characters (line breaks) escaped so it stays one line. */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');
const onOff = (value: boolean) => (value ? 'on' : 'off');

/** A login lifetime in words: whole hours, else whole minutes, else seconds. */
function lifetime(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

/** How calls reach the relay: fresh time-limited logins, one fixed login, or no relay. */
function relay(config: Config): string {
  if (config.turn) return `yes (time-limited, ${lifetime(config.turn.ttlS)})`;
  const relays = config.ice.some((entry) => [entry.urls].flat().some((u) => /^\s*turns?:/i.test(u)));
  return relays ? 'yes (fixed login)' : 'no';
}

/** The line the server prints once it listens: where, which build, and how it is set up, with yes/no for secrets. */
export function formatStartLine(config: Config, run: { port: number; version: string; helper: boolean; /** The office a new data folder was given. */ startedWith?: StartOffice; /** Sign-in settings SIGN_IN=off leaves unused (names). */ ignored?: readonly string[] }): string {
  const url = config.publicUrl ?? `http://localhost:${run.port}`;
  const ignored = run.ignored?.length ? ` (SIGN_IN=off, ignoring ${run.ignored.join(', ')})` : '';
  return oneLine(
    [
      `Shyft Office server on ${url}`,
      `version ${run.version} (commit ${config.revision})`,
      `data ${config.dataDir}`,
      // Only when START_OFFICE made a difference: a new folder that got another office than the default one.
      ...(run.startedWith && run.startedWith !== 'default' ? [`new office ${run.startedWith}`] : []),
      `sprites ${config.spritesDir}`,
      `trust proxy ${onOff(config.trustProxy !== null)}`,
      `names in logs ${onOff(config.logNames)}`,
      `admin token ${yesNo(Boolean(config.adminToken))}`,
      `sign-in ${config.signIn?.mode === 'portal' ? 'portal' : onOff(Boolean(config.signIn))}${ignored}`,
      `TURN relay ${relay(config)}`,
      `item helper ${yesNo(run.helper)}`,
      `allowed origins ${config.allowedOrigins.length}`,
    ].join(' · '),
  );
}

/** Who a join, leave or flood line is about: `"Name" (id)` with names on, the id alone with them off. */
export function who(person: { id: string; name: string }, logNames: boolean): string {
  return logNames ? `${JSON.stringify(person.name)} (${person.id})` : person.id;
}
