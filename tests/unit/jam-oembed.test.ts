import { describe, expect, it } from 'vitest';
import { oembedLookup } from '../../server/jam';

const answer = (body: unknown, status = 200) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;
const look = (fetchImpl: typeof fetch) => oembedLookup(fetchImpl)('youtube', 'jfKfPfyJRdk');

describe('the title lookup', () => {
  it('reads the title', async () => {
    expect(await look(answer({ type: 'video', title: 'Lofi  beats' }))).toEqual({ title: 'Lofi beats' });
  });
  it('lets a video through under a stand-in title when the answer has none', async () => {
    expect(await look(answer({ type: 'video' }))).toEqual({ title: 'YouTube video' });
    expect(await look(answer({ type: 'video', title: '   ' }))).toEqual({ title: 'YouTube video' });
  });
  it('does not keep the stand-in: the next lookup asks again', async () => {
    let calls = 0;
    const lookup = oembedLookup((async () => {
      calls++;
      return new Response(JSON.stringify(calls === 1 ? { type: 'video' } : { type: 'video', title: 'Real title' }));
    }) as typeof fetch);
    expect(await lookup('youtube', 'jfKfPfyJRdk')).toEqual({ title: 'YouTube video' });
    expect(await lookup('youtube', 'jfKfPfyJRdk')).toEqual({ title: 'Real title' });
  });
  it('still refuses every other answer without a title', async () => {
    expect(await look(answer({}))).toEqual({ error: 'not-found' });
    expect(await look(answer({ type: 'rich' }))).toEqual({ error: 'not-found' });
    expect(await look(answer({ type: 'Video' }))).toEqual({ error: 'not-found' });
    expect(await look(answer(null as never))).toEqual({ error: 'lookup-failed' });
    expect(await look(answer('[1]'))).toEqual({ error: 'not-found' });
    expect(await look(answer('not json'))).toEqual({ error: 'lookup-failed' });
    expect(await look(answer({ type: 'video' }, 404))).toEqual({ error: 'not-found' });
    expect(await look(answer({ type: 'video' }, 500))).toEqual({ error: 'lookup-failed' });
  });
});
