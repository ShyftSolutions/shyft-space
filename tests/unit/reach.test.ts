import { describe, expect, it, vi } from 'vitest';
import type { ClientMsg, PlayerStatus } from '../../shared/protocol';
import { DEFAULT_PREFS, type ReachPrefs } from '../../src/reach-prefs';
import type { LockManagerLike } from '../../src/reach-crosstab';
import { createReach, initReach, type ReachDeps, type ReachEnv } from '../../src/reach';

type Msg = Parameters<ReturnType<typeof createReach>['onNotify']>[0];

class FakeNote {
  static all: FakeNote[] = [];
  static permission = 'granted';
  closed = false;
  onclick: ((...a: never[]) => unknown) | null = null;
  constructor(public title: string, public opts: { body?: string; tag?: string; silent?: boolean; requireInteraction?: boolean } = {}) {
    FakeNote.all.push(this);
  }
  close() {
    this.closed = true;
  }
}

function fakeLocks(): LockManagerLike {
  const held = new Set<string>();
  return {
    async request(name, _o, cb) {
      if (held.has(name)) return cb(null);
      held.add(name);
      try {
        return await cb({});
      } finally {
        held.delete(name);
      }
    },
  };
}

class FakeAudio {
  static made = 0;
  state: 'running' | 'suspended' = 'suspended';
  currentTime = 0;
  destination = {};
  oscillators: { started: number; freq: number[] }[] = [];
  gainValues: number[] = [];
  suspends = 0;
  constructor() {
    FakeAudio.made++;
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
    this.suspends++;
  }
  createOscillator() {
    const o = { started: 0, freq: [] as number[] };
    this.oscillators.push(o);
    return {
      type: 'sine',
      frequency: { setValueAtTime: (v: number) => void o.freq.push(v) },
      connect: () => undefined,
      start: () => void o.started++,
      stop: () => undefined,
    };
  }
  createGain() {
    const rec = (v: number) => void this.gainValues.push(v);
    return { gain: { setValueAtTime: rec, linearRampToValueAtTime: rec, exponentialRampToValueAtTime: rec }, connect: () => undefined };
  }
}

interface Rig {
  env: ReachEnv;
  deps: ReachDeps;
  doc: { visibilityState: string; focus: boolean; title: string; href: string | null; links: number };
  prefs: ReachPrefs;
  sent: ClientMsg[];
  notices: { text: string; opts: { key?: string; ttlMs?: number; buttons?: { label: string; onClick: () => void }[] } }[];
  shown: Set<string>;
  online: Set<string>;
  names: Map<string, string>;
  focused: number;
  clock: { now: number };
  advance(ms: number): Promise<void>;
  audio: () => FakeAudio | undefined;
}

function rig(over: { locks?: LockManagerLike; Notification?: typeof FakeNote | undefined; hidden?: boolean; draw?: ReachEnv['drawIcon']; status?: PlayerStatus; prefs?: Partial<ReachPrefs> } = {}): Rig {
  FakeNote.all = [];
  FakeNote.permission = 'granted';
  FakeAudio.made = 0;
  const doc = { visibilityState: over.hidden === false ? 'visible' : 'hidden', focus: over.hidden === false, title: 'Shyft Office', href: null as string | null, links: 0 };
  const clock = { now: 1_000_000 };
  const timers: { at: number; fn: () => void }[] = [];
  let audio: FakeAudio | undefined;
  const r = {
    prefs: { ...DEFAULT_PREFS, ...over.prefs },
    sent: [] as ClientMsg[],
    notices: [] as Rig['notices'],
    shown: new Set<string>(),
    online: new Set<string>(['p1', 'p2']),
    names: new Map<string, string>([['p1', 'Ana']]),
    focused: 0,
    clock,
  };
  const env: ReachEnv = {
    doc: {
      get visibilityState() {
        return doc.visibilityState;
      },
      hasFocus: () => doc.focus,
      get title() {
        return doc.title;
      },
      set title(v: string) {
        doc.title = v;
      },
      iconLink: () => {
        doc.links++;
        return {
          get href() {
            return doc.href ?? '';
          },
          set href(v: string) {
            doc.href = v;
          },
        };
      },
    },
    ...('Notification' in over ? { Notification: over.Notification } : { Notification: FakeNote }),
    newAudio: () => (audio = new FakeAudio()),
    ...(over.locks ? { locks: over.locks } : {}),
    now: () => clock.now,
    setTimeout: (fn, ms) => void timers.push({ at: clock.now + ms, fn }),
    ...(over.draw !== undefined ? { drawIcon: over.draw } : { drawIcon: (dot: boolean) => (dot ? 'icon:dot' : 'icon:plain') }),
    prefs: () => r.prefs,
  };
  const deps: ReachDeps = {
    myStatus: () => over.status ?? { kind: 'available' },
    roomName: (id) => (id === 'boardroom' ? 'Boardroom' : undefined),
    isOnline: (id) => r.online.has(id),
    nameOf: (id) => r.names.get(id),
    send: (m) => void r.sent.push(m),
    notice: (text, opts) => void r.notices.push({ text, opts }),
    noticeShown: (k) => r.shown.has(k),
    focusWindow: () => void r.focused++,
  };
  return Object.assign(r, {
    env,
    deps,
    doc,
    audio: () => audio,
    async advance(ms: number) {
      clock.now += ms;
      for (const t of timers.splice(0).sort((a, b) => a.at - b.at)) {
        if (t.at <= clock.now) t.fn();
        else timers.push(t);
      }
      await new Promise((res) => setTimeout(res, 0));
    },
  }) as Rig;
}

const ring: Msg = { t: 'notify', kind: 'ring', from: 'p1', text: 'Ana' };
const show = (r: Rig) => {
  r.doc.visibilityState = 'visible';
  r.doc.focus = true;
};

describe('onNotify: desktop notice and tab mark', () => {
  it('hidden + granted + ring gives one silent notice and marks the tab', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    expect(FakeNote.all).toHaveLength(1);
    expect(FakeNote.all[0]).toMatchObject({ title: 'Shyft Office', opts: { body: 'Ana is ringing you', tag: 'ring:p1', silent: true } });
    expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
  });

  it('in front: no notice, title unchanged', async () => {
    const r = rig({ hidden: false });
    await createReach(r.env, r.deps).onNotify(ring);
    expect(FakeNote.all).toHaveLength(0);
    expect(r.doc.title).toBe('Shyft Office');
  });

  it('visible but without focus counts as away', async () => {
    const r = rig({ hidden: false });
    r.doc.focus = false;
    await createReach(r.env, r.deps).onNotify(ring);
    expect(FakeNote.all).toHaveLength(1);
  });

  it('Do Not Disturb: no notice, title still marked', async () => {
    const r = rig({ status: { kind: 'dnd' } });
    await createReach(r.env, r.deps).onNotify(ring);
    expect(FakeNote.all).toHaveLength(0);
    expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
  });

  it('permission default or denied, or no Notification at all: no throw, title marked', async () => {
    for (const permission of ['default', 'denied']) {
      const r = rig();
      FakeNote.permission = permission;
      await createReach(r.env, r.deps).onNotify(ring);
      expect(FakeNote.all).toHaveLength(0);
      expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
    }
    const r = rig({ Notification: undefined });
    await expect(createReach(r.env, r.deps).onNotify(ring)).resolves.toBeUndefined();
    expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
  });

  it('a throwing Notification constructor does not break anything', async () => {
    const r = rig();
    r.env.Notification = class {
      static permission = 'granted';
      constructor() {
        throw new Error('boom');
      }
      close() {}
      onclick = null;
    };
    await expect(createReach(r.env, r.deps).onNotify(ring)).resolves.toBeUndefined();
    expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
  });

  it('counts several and shows the newest text; the room name comes from deps', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    await c.onNotify({ t: 'notify', kind: 'knock', memberId: 'm1', text: 'Cy', areaId: 'boardroom' });
    expect(r.doc.title).toBe('(2) Cy is knocking at Boardroom · Shyft Office');
    expect(FakeNote.all[1]!.opts.tag).toBe('knock:m1');
  });

  it('a ring answer takes the name from the sender id, not from the server sentence', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify({ t: 'notify', kind: 'ringResult', from: 'p1', ok: false, text: 'Ana is in a match.' });
    expect(FakeNote.all[0]!.opts.body).toBe('Ana is in a match');
    await c.onNotify({ t: 'notify', kind: 'ringResult', from: 'p1', ok: true });
    expect(FakeNote.all[1]!.opts.body).toBe('Ana is on the way');
    expect(r.doc.title).toBe('(2) Ana is on the way · Shyft Office');
  });

  it('a ring answer from someone the client does not know, or with names hidden', async () => {
    const r = rig();
    await createReach(r.env, r.deps).onNotify({ t: 'notify', kind: 'ringResult', from: 'zz', ok: true });
    expect(FakeNote.all[0]!.opts.body).toBe('They are on their way');
    const h = rig({ prefs: { hideNames: true } });
    await createReach(h.env, h.deps).onNotify({ t: 'notify', kind: 'ringResult', from: 'p1', ok: false, text: 'There is no room beside you.' });
    expect(FakeNote.all[0]!.opts.body).toBe('Your ring was not answered');
  });

  it('hideNames applies to the notice and the title', async () => {
    const r = rig({ prefs: { hideNames: true } });
    await createReach(r.env, r.deps).onNotify(ring);
    expect(FakeNote.all[0]!.opts.body).toBe('Someone is ringing you');
    expect(r.doc.title).toBe('(1) Someone is ringing you · Shyft Office');
  });

  it('kinds that are not reaches do nothing', async () => {
    const r = rig();
    await createReach(r.env, r.deps).onNotify({ t: 'notify', kind: 'error', text: 'x' });
    expect(FakeNote.all).toHaveLength(0);
    expect(r.doc.title).toBe('Shyft Office');
  });

  it('click focuses the window, closes the notice and sends nothing', async () => {
    const r = rig();
    await createReach(r.env, r.deps).onNotify(ring);
    const n = FakeNote.all[0]!;
    n.onclick?.();
    expect(r.focused).toBe(1);
    expect(n.closed).toBe(true);
    expect(r.sent).toEqual([]);
  });

  it('two tabs on one lock manager show one notice for the same tag', async () => {
    const locks = fakeLocks();
    const a = rig({ locks });
    const b = rig({ locks });
    FakeNote.all = [];
    await Promise.all([createReach(a.env, a.deps).onNotify(ring), createReach(b.env, b.deps).onNotify(ring)]);
    expect(FakeNote.all).toHaveLength(1);
    expect(a.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
    expect(b.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
  });
});

describe('expiry rewrite', () => {
  it('replaces a shown ring under the same tag once its life is over', async () => {
    const r = rig();
    await createReach(r.env, r.deps).onNotify(ring);
    await r.advance(30_000);
    expect(FakeNote.all).toHaveLength(2);
    expect(FakeNote.all[1]).toMatchObject({ opts: { body: 'Ana rang you', tag: 'ring:p1', silent: true } });
  });

  it('does nothing when the notice was closed or the tab came back', async () => {
    const r = rig();
    await createReach(r.env, r.deps).onNotify(ring);
    FakeNote.all[0]!.onclick?.();
    await r.advance(30_000);
    expect(FakeNote.all).toHaveLength(1);
    const q = rig();
    const c = createReach(q.env, q.deps);
    await c.onNotify(ring);
    show(q);
    c.onFront();
    await q.advance(30_000);
    expect(FakeNote.all).toHaveLength(1);
  });
});

describe('onFront', () => {
  it('is a no-op while the tab is still hidden', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    c.onFront();
    expect(r.doc.title).toBe('(1) Ana is ringing you · Shyft Office');
    expect(FakeNote.all[0]!.closed).toBe(false);
  });

  it('restores the title, closes notices and shows the missed line with Ring back', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    await c.onNotify({ t: 'notify', kind: 'wave', from: 'p2', text: 'Ben' });
    r.clock.now += 3 * 60_000;
    show(r);
    c.onFront();
    expect(r.doc.title).toBe('Shyft Office');
    expect(FakeNote.all.every((n) => n.closed)).toBe(true);
    expect(r.notices).toHaveLength(1);
    const n = r.notices[0]!;
    expect(n.text).toBe('While you were away: Ana rang (3 min ago) · Ben waved');
    expect(n.opts).toMatchObject({ key: 'reach-missed', ttlMs: 20_000 });
    expect(n.opts.buttons!.map((b) => b.label)).toEqual(['Ring Ana back', 'OK']);
    n.opts.buttons![0]!.onClick();
    expect(r.sent).toEqual([{ t: 'ring', to: 'p1' }]);
    // The list is spent: coming back again says nothing.
    c.onFront();
    expect(r.notices).toHaveLength(1);
  });

  it('offers no Ring back when the ringer left', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    r.online.delete('p1');
    show(r);
    c.onFront();
    expect(r.notices[0]!.opts.buttons!.map((b) => b.label)).toEqual(['OK']);
  });

  it('does not repeat a fresh ring whose notice is still on screen, but lists an old one anyway', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    r.clock.now += 10_000;
    r.shown.add('ring:p1');
    show(r);
    c.onFront();
    expect(r.notices).toHaveLength(0);

    const q = rig();
    const d = createReach(q.env, q.deps);
    await d.onNotify(ring);
    q.clock.now += 50_000;
    q.shown.add('ring:p1');
    show(q);
    d.onFront();
    expect(q.notices).toHaveLength(1);
    expect(q.notices[0]!.text).toContain('Ana rang');
  });

  it('hidden names never reach the missed line or the button', async () => {
    const r = rig({ prefs: { hideNames: true } });
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    show(r);
    c.onFront();
    expect(r.notices[0]!.text).toBe('While you were away: Someone rang (just now)');
    expect(r.notices[0]!.opts.buttons!.map((b) => b.label)).toEqual(['Ring back', 'OK']);
  });
});

describe('chime', () => {
  it('creates no audio context before unlockAudio, and onNotify never creates one', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    expect(FakeAudio.made).toBe(0);
    c.unlockAudio();
    c.unlockAudio();
    expect(FakeAudio.made).toBe(1);
  });

  it('after unlock a hidden ring plays two notes at 0.15 x volume', async () => {
    const r = rig({ prefs: { volume: 0.8 } });
    const c = createReach(r.env, r.deps);
    c.unlockAudio();
    await r.advance(10);
    await c.onNotify(ring);
    const a = r.audio()!;
    expect(a.oscillators).toHaveLength(2);
    expect(a.oscillators.every((o) => o.started === 1)).toBe(true);
    expect(a.oscillators.map((o) => o.freq[0])).toEqual([880, 660]);
    expect(Math.max(...a.gainValues)).toBeCloseTo(0.15 * 0.8, 6);
  });

  it('suspends the context again after playing', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    c.unlockAudio();
    await r.advance(10);
    await c.onNotify(ring);
    expect(r.audio()!.state).toBe('running');
    await r.advance(5000);
    expect(r.audio()!.state).toBe('suspended');
  });

  it('two rings a second apart chime once', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    c.unlockAudio();
    await c.onNotify(ring);
    await r.advance(1000);
    await c.onNotify({ t: 'notify', kind: 'ring', from: 'p2', text: 'Ben' });
    expect(r.audio()!.oscillators).toHaveLength(2);
    await r.advance(3000);
    await c.onNotify({ t: 'notify', kind: 'ring', from: 'p2', text: 'Ben' });
    expect(r.audio()!.oscillators).toHaveLength(4);
  });

  it('two controllers on one lock manager chime once', async () => {
    const locks = fakeLocks();
    const a = rig({ locks });
    const b = rig({ locks });
    const ca = createReach(a.env, a.deps);
    const cb = createReach(b.env, b.deps);
    ca.unlockAudio();
    cb.unlockAudio();
    await Promise.all([ca.onNotify(ring), cb.onNotify(ring)]);
    expect((a.audio()?.oscillators.length ?? 0) + (b.audio()?.oscillators.length ?? 0)).toBe(2);
  });

  it('sound off, volume 0, DND, in front, or a wave: no oscillator', async () => {
    const cases: [Partial<ReachPrefs>, PlayerStatus | undefined, boolean, Msg][] = [
      [{ sound: false }, undefined, true, ring],
      [{ volume: 0 }, undefined, true, ring],
      [{}, { kind: 'dnd' }, true, ring],
      [{}, undefined, false, ring],
      [{}, undefined, true, { t: 'notify', kind: 'wave', from: 'p1', text: 'Ana' }],
    ];
    for (const [prefs, status, hidden, msg] of cases) {
      const r = rig({ prefs, ...(status ? { status } : {}), hidden });
      const c = createReach(r.env, r.deps);
      c.unlockAudio();
      await c.onNotify(msg);
      expect(r.audio()?.oscillators ?? []).toHaveLength(0);
    }
  });

  it('a context that will not resume is skipped silently; the notice and title still happen', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    c.unlockAudio();
    await r.advance(10);
    const a = r.audio()!;
    a.resume = async () => {
      throw new Error('blocked');
    };
    await c.onNotify(ring);
    expect(a.oscillators).toHaveLength(0);
    expect(FakeNote.all).toHaveLength(1);
  });

  it('playTest plays the chime and unlocks audio, whatever the sound switch says', async () => {
    const r = rig({ prefs: { sound: false, volume: 0.4 } });
    const c = createReach(r.env, r.deps);
    await c.playTest();
    const a = r.audio()!;
    expect(a.oscillators).toHaveLength(2);
    expect(Math.max(...a.gainValues)).toBeCloseTo(0.06, 6);
  });
});

describe('tab icon', () => {
  it('switches plain, dot, plain', async () => {
    const r = rig();
    const c = createReach(r.env, r.deps);
    expect(r.doc.href).toBe('icon:plain');
    await c.onNotify(ring);
    expect(r.doc.href).toBe('icon:dot');
    show(r);
    c.onFront();
    expect(r.doc.href).toBe('icon:plain');
  });

  it('draws each icon once', async () => {
    const draw = vi.fn((dot: boolean) => (dot ? 'icon:dot' : 'icon:plain'));
    const r = rig({ draw });
    const c = createReach(r.env, r.deps);
    await c.onNotify(ring);
    await c.onNotify({ t: 'notify', kind: 'wave', from: 'p2', text: 'Ben' });
    show(r);
    c.onFront();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('a drawIcon that returns null leaves no link and does not throw', async () => {
    const r = rig({ draw: () => null });
    const c = createReach(r.env, r.deps);
    await expect(c.onNotify(ring)).resolves.toBeUndefined();
    expect(r.doc.links).toBe(0);
    expect(r.doc.href).toBeNull();
  });

  it('works with no drawIcon at all', async () => {
    const r = rig();
    delete r.env.drawIcon;
    await expect(createReach(r.env, r.deps).onNotify(ring)).resolves.toBeUndefined();
  });
});

describe('module surface', () => {
  it('exports initReach', () => {
    expect(typeof initReach).toBe('function');
  });
});
