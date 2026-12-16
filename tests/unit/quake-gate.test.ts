import { describe, expect, it } from 'vitest';
import { FrameGate, type GatePort } from '../../src/quake/gate';
import type { GameMessage } from '../../src/quake/messages';

const frame = { name: 'the frame' };
const win = (data: unknown, over: { source?: unknown; origin?: string } = {}) => ({ source: frame, origin: 'null', data, ...over });
const save = { quake: 'save', name: 'fte/evil.sav', text: 'x' };

/** A private line whose far end is ours to speak into. */
function line() {
  let closed = 0;
  const port: GatePort = { onmessage: null, close: () => closed++ };
  return { port, said: (data: unknown) => port.onmessage?.({ data } as MessageEvent), closed: () => closed };
}
function started(g = new FrameGate()) {
  const l = line();
  const got: GameMessage[] = [];
  g.loaded();
  g.begin(l.port, (m) => got.push(m));
  return { g, l, got };
}

describe('before the start, the window is read', () => {
  it('reads our frame while it is still the first page', () => {
    const g = new FrameGate();
    expect(g.loaded()).toBe(false);
    expect(g.read(win({ quake: 'ready' }), frame)).toEqual({ kind: 'ready' });
    expect(g.read(win({ quake: 'back' }), frame)).toEqual({ kind: 'back' });
    expect(g.read(win({ quake: 'left' }), frame)).toEqual({ kind: 'left' });
    expect(g.reading).toBe(false);
  });

  it.each([['save', save], ['quit', { quake: 'quit' }], ['running', { quake: 'running' }], ['failed', { quake: 'failed', text: 'no' }]])('ignores %s: no engine runs yet', (_what, data) => {
    const g = new FrameGate();
    g.loaded();
    expect(g.read(win(data), frame)).toBeNull();
    expect(g.reading).toBe(true);
  });

  it('still refuses another window or origin, and that does not end the game', () => {
    const g = new FrameGate();
    expect(g.read(win({ quake: 'back' }, { source: {} }), frame)).toBeNull();
    expect(g.read(win({ quake: 'back' }, { origin: 'https://evil.example' }), frame)).toBeNull();
    expect(g.reading).toBe(true);
  });
});

describe('after the start, only the private line is believed', () => {
  it.each([
    ['a valid save', save],
    ['quit', { quake: 'quit' }],
    ['back', { quake: 'back' }],
    ['failed', { quake: 'failed', text: 'no' }],
    ['running', { quake: 'running' }],
    ['a second ready', { quake: 'ready' }],
  ])('a window message of %s is ignored, though its source and origin are right', (_what, data) => {
    const { g, got } = started();
    expect(g.read(win(data), frame)).toBeNull();
    expect(got).toEqual([]);
    expect(g.reading).toBe(true);
  });

  it('what comes over the port is delivered, with the same shape rules', () => {
    const { l, got } = started();
    l.said(save);
    l.said({ quake: 'running' });
    l.said({ quake: 'failed', text: 'x'.repeat(301) }); // too long
    l.said({ quake: 'ready' }); // belongs to the time before the start
    l.said('junk');
    l.said({ quake: 'start' });
    expect(got).toEqual([{ kind: 'save', name: 'fte/evil.sav', text: 'x' }, { kind: 'running' }]);
  });

  it('`left` from the window still closes the game: all it can do', () => {
    const { g, l } = started();
    expect(g.read(win({ quake: 'left' }), frame)).toEqual({ kind: 'left' });
    expect(g.reading).toBe(false);
    expect(l.closed()).toBe(1);
  });

  it('`left` from the port is delivered once and closes the line', () => {
    const { g, l, got } = started();
    l.said({ quake: 'left' });
    expect(got).toEqual([{ kind: 'left' }]);
    expect(g.reading).toBe(false);
    expect(l.closed()).toBe(1);
    l.said(save); // a save that arrives after it
    expect(got).toHaveLength(1);
  });
});

describe('closing', () => {
  it('after close nothing from the port or the window is read, and the line is closed with its handler dropped', () => {
    const { g, l, got } = started();
    const handler = l.port.onmessage; // a message already on its way when the line is closed
    g.close();
    handler?.({ data: save } as MessageEvent);
    expect(l.port.onmessage).toBeNull();
    expect(l.closed()).toBe(1);
    expect(g.read(win({ quake: 'left' }), frame)).toBeNull();
    expect(got).toEqual([]);
  });

  it('a second load means the frame left: the line is closed and a later save is not read', () => {
    const { g, l, got } = started();
    expect(g.loaded()).toBe(true);
    expect(g.loaded()).toBe(false); // told once
    expect(l.closed()).toBe(1);
    l.port.onmessage?.({ data: save } as MessageEvent); // a handler that was somehow still there
    expect(got).toEqual([]);
    expect(g.read(win(save), frame)).toBeNull();
  });

  it('a gate that is closed cannot be started', () => {
    const g = new FrameGate();
    g.close();
    const l = line();
    g.begin(l.port, () => {});
    expect(l.port.onmessage).toBeNull();
  });

  it('a gate that has its line does not take a second one', () => {
    const { g, l, got } = started();
    const other = line();
    g.begin(other.port, (m) => got.push(m));
    other.said(save);
    expect(got).toEqual([]);
    l.said(save);
    expect(got).toHaveLength(1);
  });

  it('a second load before any start closes the window path too', () => {
    const g = new FrameGate();
    g.loaded();
    expect(g.loaded()).toBe(true);
    expect(g.read(win({ quake: 'save', name: 'fte/evil.sav', text: 'x' }), frame)).toBeNull();
  });
});
