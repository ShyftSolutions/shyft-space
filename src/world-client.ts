// Keeps this browser's copy of the office in step with the server's published layout, and wraps the builder API.
import { currentCatalog } from '../shared/catalog';
import type { DeskLook } from '../shared/desk-look';
import type { Layout } from '../shared/layout';
import { setWorld } from '../shared/map';
import { compileWorld } from '../shared/world';
import { at } from './base';
import { session } from './session';
import { sawAnswer } from './signed-out-answers';

export interface ApiResult<T = any> {
  status: number;
  body: T;
}

/**
 * Calls the builder HTTP API as this connection. When no answer comes (the connection dropped, the server restarted, or the
 * answer broke off halfway) it gives status 0 and an empty body (`null`, as for an answer with no text) and never throws, so a
 * caller treats it like any other failure. Whether the server did the work before the answer was lost is not known.
 */
export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<ApiResult<T>> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(at(path), {
      method,
      headers: { 'x-shyft-session': session.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    status = res.status;
    text = await res.text();
  } catch {
    return { status: 0, body: null as T }; // `null` is the empty body for any T, as for an answer with no text
  }
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  sawAnswer(status, parsed); // a sign-in that has run out shows here (only watched where people sign in at a provider)
  return { status, body: parsed as T };
}

export interface Published {
  rev: number;
  layout: Layout;
  by: { name: string };
  at: number;
}

/** The layout this browser last loaded, which builders start their drafts from. */
export let published: Published | null = null;

/** The look of every claimed desk that has one, by desk id, as the server last said. */
export let deskLooks: Record<string, DeskLook> = {};

/** Sets the desk looks. With `redraw`, the office is compiled again so they show at once. */
export function setDeskLooks(looks: Record<string, DeskLook>, redraw = true) {
  deskLooks = looks;
  if (redraw) recompile();
}

/** The custom objects or desk looks changed: recompile the office we have, so they show or vanish. */
export function recompile() {
  if (published) setWorld(compileWorld(published.layout, currentCatalog(), deskLooks));
}

/** Fetches a published revision (the current one when `rev` is omitted) and makes it the office. */
export async function loadLayout(rev?: number): Promise<Published | null> {
  const r = await api<Published>(rev === undefined ? '/api/layout' : `/api/layout?rev=${rev}`);
  if (r.status !== 200) return null;
  published = r.body;
  session.layoutRev = r.body.rev;
  setWorld(compileWorld(r.body.layout, currentCatalog(), deskLooks));
  return r.body;
}
