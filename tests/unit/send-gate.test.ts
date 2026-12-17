import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SendGate, afterWelcomeFlow, welcomeFlow } from '../../src/send-gate';

/** A page in miniature with no frame loop at all: `sendState` is the gated send, `welcome` is the welcome case. */
function page() {
  const gate = new SendGate();
  const sent: string[] = [];
  const settled: number[] = [];
  const errors: unknown[] = [];
  const sendState = (why: string) => {
    if (gate.open) sent.push(why);
  };
  /** A welcome for one connection: the gate opens inside it, then the office load starts. */
  const welcome = (name: string, load: () => Promise<void>) => {
    const token = gate.welcome();
    return afterWelcomeFlow(gate, token, {
      load,
      settle: () => settled.push(1),
      sendPlace: () => sendState(name),
      onError: (e) => errors.push(e),
    });
  };
  return { gate, sent, settled, errors, sendState, welcome };
}

const later = () => {
  let done!: () => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    done = res;
    fail = rej;
  });
  return { promise, done, fail };
};

describe('SendGate', () => {
  it('sends nothing before a welcome has been handled', () => {
    const p = page();
    p.sendState('frame');
    expect(p.sent).toEqual([]);
  });

  it('after the first welcome it waits for the first office as well', async () => {
    const p = page();
    const load = later();
    const flow = p.welcome('c1', () => load.promise);
    p.sendState('frame');
    expect(p.sent).toEqual([]); // welcomed, office not loaded
    load.done();
    await flow;
    expect(p.sent).toEqual(['c1']);
    expect(p.settled).toHaveLength(1);
  });

  it('a first load that went down with its connection settles nothing: the next connection brings the office, then the place goes out', async () => {
    const gate = new SendGate(), sent: string[] = [];
    const flow = (name: string, token: number, load: () => Promise<void>, office: () => boolean) =>
      afterWelcomeFlow(gate, token, { load, settle: office, sendPlace: () => sent.push(name), onError: () => {} });
    const first = later();
    const one = flow('c1', gate.welcome(), () => first.promise, () => false);
    gate.lose(); // the connection goes while the office loads
    first.fail(new Error('network'));
    await one;
    const token = gate.welcome();
    expect(gate.open).toBe(false); // welcomed again, but there is still no office to stand in
    await flow('c2', token, async () => {}, () => true);
    expect(gate.open).toBe(true);
    expect(sent).toEqual(['c2']);
  });

  it('a hidden tab (no frame ever runs) still sends its place, once, from the welcome flow', async () => {
    const p = page();
    await p.welcome('c1', async () => {});
    expect(p.sent).toEqual(['c1']);
    p.gate.lose(); // network off
    await p.welcome('c2', async () => {}); // network on
    expect(p.sent).toEqual(['c1', 'c2']);
  });

  it('closes on every loss and stays closed until the next welcome is handled', async () => {
    const p = page();
    await p.welcome('c1', async () => {});
    expect(p.gate.open).toBe(true);
    p.gate.lose();
    expect(p.gate.open).toBe(false);
    p.sendState('frame');
    expect(p.sent).toEqual(['c1']);
    p.gate.welcome();
    expect(p.gate.open).toBe(true); // the office is known from the first connection
  });

  it('a load that throws still sends the place and reports the error', async () => {
    const p = page();
    const boom = new Error('load failed');
    await p.welcome('c1', () => Promise.reject(boom));
    expect(p.errors).toEqual([boom]);
    expect(p.settled).toHaveLength(1);
    expect(p.sent).toEqual(['c1']);
  });

  it('a load that throws on a reconnect still sends the place', async () => {
    const p = page();
    await p.welcome('c1', async () => {});
    p.gate.lose();
    await p.welcome('c2', () => Promise.reject(new Error('x')));
    expect(p.sent).toEqual(['c1', 'c2']);
  });

  it('a load of an earlier connection that ends before the next welcome does not open the gate', async () => {
    const p = page();
    await p.welcome('c1', async () => {});
    p.gate.lose();
    const slow = later();
    const flow2 = p.welcome('c2', () => slow.promise); // c2 welcomed, its load pending
    p.gate.lose(); // lost again before it finished
    slow.done();
    await flow2;
    expect(p.gate.open).toBe(false);
    expect(p.sent).toEqual(['c1']);
  });

  it('an earlier connection\'s load finishing during the next one sends nothing and does not open a first office early', async () => {
    const p = page();
    const slow1 = later();
    const flow1 = p.welcome('c1', () => slow1.promise);
    p.gate.lose();
    const slow2 = later();
    const flow2 = p.welcome('c2', () => slow2.promise);
    slow1.done(); // the earlier one is done: the office is known, but the place is not its to send
    await flow1;
    expect(p.sent).toEqual([]);
    expect(p.gate.open).toBe(true); // c2's welcome was handled and the office is now loaded: the frame loop may send
    slow2.done();
    await flow2;
    expect(p.sent).toEqual(['c2']);
  });

  it('an earlier connection\'s load finishing before the next welcome leaves the gate shut', async () => {
    const p = page();
    const slow1 = later();
    const flow1 = p.welcome('c1', () => slow1.promise);
    p.gate.lose();
    slow1.done();
    await flow1;
    expect(p.gate.open).toBe(false);
    expect(p.sent).toEqual([]);
    await p.welcome('c2', async () => {});
    expect(p.sent).toEqual(['c2']);
  });
});

describe('welcomeFlow (handling a welcome always ends with the gate open)', () => {
  /** Runs a welcome and notes what happens in which order; a place is noted only when the gate lets it out. */
  function run(opts: { first?: () => void; rest?: () => void; place?: () => void; knownOffice?: boolean } = {}) {
    const gate = new SendGate();
    if (opts.knownOffice) gate.officeLoaded();
    const log: string[] = [];
    const go = () =>
      welcomeFlow(gate, {
        first: () => { log.push('first'); opts.first?.(); },
        rest: () => { log.push('rest'); opts.rest?.(); },
        sendPlace: () => { if (gate.open) log.push('place'); opts.place?.(); },
        load: (token) => log.push(`load ${gate.isCurrent(token)}`),
      });
    return { gate, log, go };
  }
  const broken = () => { throw new Error('broken on purpose'); };

  it('on a reconnect sends the place at once, before the loads are even started', () => {
    const { log, go } = run({ knownOffice: true });
    go();
    expect(log).toEqual(['first', 'rest', 'place', 'load true']);
  });

  it('on the first connection the place still waits for the first office', () => {
    const { gate, log, go } = run();
    go();
    expect(log).toEqual(['first', 'rest', 'load true']);
    gate.officeLoaded();
    expect(gate.open).toBe(true);
  });

  it.each(['first', 'rest'] as const)('a throw in "%s" opens the gate and starts the load all the same, and is passed on to be reported', (where) => {
    const { gate, log, go } = run({ knownOffice: true, [where]: broken });
    expect(go).toThrow('broken on purpose');
    expect(gate.open).toBe(true);
    expect(log.slice(-2)).toEqual(['place', 'load true']);
  });

  it('a throw while the place is sent still starts the load, without which a first connection never opens the gate', () => {
    const { log, go } = run({ place: broken });
    expect(go).toThrow('broken on purpose');
    expect(log).toEqual(['first', 'rest', 'load true']);
  });

  it('is what the page does with a welcome: status, preferences and devices first', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
    const welcome = main.slice(main.indexOf("case 'welcome':"), main.indexOf("case 'join':"));
    const order = ['welcomeFlow(sendGate', 'first:', "t: 'status'", "t: 'statusPrefs'", "t: 'media'", 'rest:', 'setDeskLooks(', 'updateCustomObjects(', 'setOffice(', 'sendPlace:', 'load:'].map((s) => welcome.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
