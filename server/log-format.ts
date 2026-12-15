/**
 * What the server writes to its log about itself and the people in the office. One line per event, never a secret
 * (ADMIN_TOKEN, TURN_USER, TURN_PASS, ITEM_AI_KEY), never chat text; display names only when LOG_NAMES is on.
 */
import type { Config } from './config';

/** A value from the environment shown in a log line: control characters (line breaks) escaped so it stays one line. */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');
const onOff = (value: boolean) => (value ? 'on' : 'off');

/** The line the server prints once it listens: where, which build, and how it is set up, with yes/no for secrets. */
export function formatStartLine(config: Config, run: { port: number; version: string; helper: boolean }): string {
  const url = config.publicUrl ?? `http://localhost:${run.port}`;
  return oneLine(
    [
      `Shyft Office server on ${url}`,
      `version ${run.version} (commit ${config.revision})`,
      `data ${config.dataDir}`,
      `sprites ${config.spritesDir}`,
      `trust proxy ${onOff(config.trustProxy !== null)}`,
      `names in logs ${onOff(config.logNames)}`,
      `admin token ${yesNo(Boolean(config.adminToken))}`,
      `TURN relay ${yesNo(config.ice.length > 1)}`,
      `item helper ${yesNo(run.helper)}`,
      `allowed origins ${config.allowedOrigins.length}`,
    ].join(' · '),
  );
}

/** Who a join, leave or flood line is about: `"Name" (id)` with names on, the id alone with them off. */
export function who(person: { id: string; name: string }, logNames: boolean): string {
  return logNames ? `${JSON.stringify(person.name)} (${person.id})` : person.id;
}
