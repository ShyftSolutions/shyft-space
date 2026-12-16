import { afterEach, describe, expect, it, vi } from 'vitest';
import { runImport } from '../../src/pointing/import';
import { api, loadLayout } from '../../src/world-client';

// What the builder, the studio and the pointing import see when the connection breaks while a request is on its way.
const answer = (status: number, text: () => Promise<string>) => Promise.resolve({ status, text });
const fetchWith = (impl: () => Promise<unknown>) => vi.stubGlobal('fetch', vi.fn(impl));

afterEach(() => vi.unstubAllGlobals());

describe('api() when no answer comes', () => {
  it('gives status 0 and an empty body when the request cannot be sent or the connection drops', async () => {
    fetchWith(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(api('/api/draft')).resolves.toEqual({ status: 0, body: null });
  });

  it('gives status 0 and an empty body when the answer breaks off halfway', async () => {
    fetchWith(() => answer(200, () => Promise.reject(new TypeError('network error'))));
    await expect(api('/api/draft')).resolves.toEqual({ status: 0, body: null });
  });

  it('gives status 0 for a request cut off by the page, too', async () => {
    fetchWith(() => Promise.reject(new DOMException('aborted', 'AbortError')));
    await expect(api('/api/publish', 'POST', { baseRev: 1 })).resolves.toEqual({ status: 0, body: null });
  });

  it('leaves real answers as they were: JSON, an empty body, plain text', async () => {
    fetchWith(() => answer(200, async () => '{"rev":3}'));
    await expect(api('/api/draft')).resolves.toEqual({ status: 200, body: { rev: 3 } });
    fetchWith(() => answer(500, async () => ''));
    await expect(api('/api/draft')).resolves.toEqual({ status: 500, body: null });
    fetchWith(() => answer(409, async () => '{"error":"clash","currentRev":4}'));
    await expect(api('/api/publish', 'POST', {})).resolves.toEqual({ status: 409, body: { error: 'clash', currentRev: 4 } });
    fetchWith(() => answer(502, async () => 'Bad Gateway'));
    await expect(api('/api/draft')).resolves.toEqual({ status: 502, body: 'Bad Gateway' });
  });

  it('loadLayout reports no office when nothing answered, and does not throw', async () => {
    fetchWith(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(loadLayout()).resolves.toBeNull();
    await expect(loadLayout(3)).resolves.toBeNull();
  });
});

describe('the pointing import when a part gets no answer', () => {
  const rows = [{ title: 'a' }, { title: 'b' }] as never;

  it('ends with the failed line at that part, with no tickets counted', async () => {
    fetchWith(() => Promise.reject(new TypeError('Failed to fetch')));
    const post = async (r: unknown) => (await import('../../src/world-client')).api('/api/pointing/import', 'POST', { rows: r });
    const out = await runImport(rows, post as never);
    expect(out).toMatchObject({ added: 0, total: 2, failed: 0 });
  });
});
