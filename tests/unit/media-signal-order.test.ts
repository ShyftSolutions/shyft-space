import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePc, Harness, installFakeRtc, makePair, uninstallFakeRtc, type PcCall, type RtcStats } from './fixtures/fake-rtc';

// Each connection takes what the other side sends one message at a time. One real `MeshTransport` with the other side's
// messages made by hand, so a test decides exactly which browser call is still busy when the next message arrives.

let stats: RtcStats;

beforeEach(() => {
  vi.useFakeTimers();
  ({ stats } = installFakeRtc());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  uninstallFakeRtc();
});

const offer = (pc: number) => ({ type: 'offer', sdp: `fake:${pc}:1` });
const answer = (pc: number) => ({ type: 'answer', sdp: `fake:${pc}:1` });
const candidate = (pc: number) => ({ candidate: 'cand', usernameFragment: `${pc}:1` });

/** The app as `me`, linked to one other person. `'1'` waits for the other side's offer (polite), `'2'` offers first. */
async function alone(me: '1' | '2') {
  const other = me === '1' ? '2' : '1';
  const h = new Harness([me]);
  h.setLinks(me, [other]);
  await h.advance(5);
  const pc = () => {
    const found = h.pc(me, other);
    if (!found) throw new Error('no connection');
    return found;
  };
  /** The tag this side puts on its messages now; it has to have sent one. */
  const tag = () => String(h.log.filter((m) => m.from === me).at(-1)?.data.gen);
  const say = (data: Record<string, unknown>) => h.t(me).onSignal(other, data);
  return { h, me, other, pc, tag, say };
}

/** Holds the calls `match` picks until `release()`. Never released: a browser call that never finishes. */
function holdCalls(match: (call: PcCall, pc: FakePc) => boolean) {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  FakePc.hold = (pc, call) => (match(call, pc) ? gate : undefined);
  return { release };
}

const ops = (pc: FakePc) => pc.calls.map((c) => c.op);

describe('messages from one person are taken one at a time', () => {
  it('with nothing waiting, the browser is asked in the same tick the message arrives', async () => {
    const { pc, say } = await alone('1');
    const done = say({ gen: 'g1', description: offer(900) });
    expect(ops(pc())).toEqual(['remote']);
    await done;
  });

  it('a candidate behind an offer waits until that offer is applied and our answer is out', async () => {
    const { h, pc, say } = await alone('1');
    const held = holdCalls((c) => c.op === 'remote');
    const first = say({ gen: 'g1', description: offer(900) });
    const second = say({ gen: 'g1', candidate: candidate(900) });
    const settled: string[] = [];
    void first.then(() => settled.push(`offer, answers sent ${h.sent('answer')}`));
    void second.then(() => settled.push('candidate'));
    await h.advance(50);
    expect(ops(pc())).toEqual(['remote']);
    expect(settled).toEqual([]);
    held.release();
    await second;
    expect(ops(pc())).toEqual(['remote', 'local', 'candidate']);
    expect(pc().received.has('900:1')).toBe(true);
    expect(settled).toEqual(['offer, answers sent 1', 'candidate']); // each promise settles with its own message
  });

  it('a message is judged when its turn comes, not when it arrives', async () => {
    const { h, pc, say } = await alone('1');
    const held = holdCalls((c, p) => c === p.calls[0]);
    // An untagged offer is busy. On arrival the tag `g1` below means nothing yet: a candidate judged then would be thrown away.
    void say({ description: offer(900) });
    void say({ gen: 'g1', description: offer(901) });
    const last = say({ gen: 'g1', candidate: candidate(901) });
    await h.advance(20);
    held.release();
    await last;
    expect(pc().remoteDescription?.sdp).toBe('fake:901:1');
    expect(pc().received.has('901:1')).toBe(true);
  });

  it('the second copy of an answer is seen to be one, because the first has been applied by then', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pc, tag, say } = await alone('2');
    void say({ gen: 'g1', to: tag(), description: answer(900) });
    await say({ gen: 'g1', to: tag(), description: answer(900) });
    expect(pc().calls.filter((c) => c.op === 'remote')).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('one that fails does not stop the ones behind it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { h, pc, say } = await alone('1');
    await say({ gen: 'g1', description: offer(900) });
    void say({ gen: 'g1', candidate: candidate(777) }); // for other credentials: the browser refuses it
    void say({ gen: 'g1', candidate: candidate(900) });
    await say({ gen: 'g1', description: offer(900) });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(pc().received.has('900:1')).toBe(true);
    expect(h.sent('answer')).toBe(2);
  });

  it('two people do not wait for each other', async () => {
    const h = new Harness(['1']);
    h.setLinks('1', ['2', '3']);
    await h.advance(5);
    const stuck = h.pc('1', '2');
    holdCalls((_c, p) => p === stuck);
    void h.t('1').onSignal('2', { gen: 'g2', description: offer(900) });
    await h.t('1').onSignal('3', { gen: 'g3', description: offer(901) });
    expect(h.log.filter((m) => m.kind === 'answer').map((m) => m.to)).toEqual(['3']);
  });
});

describe('a connection that is replaced or dropped while messages wait', () => {
  it('the other side rebuilt: its offer is followed at once, and it and the candidate right behind it both reach the fresh connection', async () => {
    const { h, pc, say } = await alone('1');
    await say({ gen: 'g1', description: offer(900) });
    await h.advance(50);
    const old = pc();
    const held = holdCalls((c, p) => p === old && c.op === 'candidate');
    void say({ gen: 'g1', candidate: candidate(900) }); // busy
    void say({ gen: 'g2', description: offer(901) }); // the other side's fresh connection
    const last = say({ gen: 'g2', candidate: candidate(901) });
    expect(pc()).not.toBe(old); // in the same tick, not after the busy candidate: the other side has closed that connection
    held.release();
    await last;
    expect(pc()).not.toBe(old);
    expect(stats.created).toBe(2);
    expect(ops(pc())).toEqual(['remote', 'local', 'candidate']);
    expect(pc().remoteDescription?.sdp).toBe('fake:901:1');
    expect(pc().received.has('901:1')).toBe(true);
  });

  it('a message that arrives while the fresh connection is applying the offer that caused it waits its turn there', async () => {
    const { h, pc, say } = await alone('1');
    await say({ gen: 'g1', description: offer(900) });
    const old = pc();
    const held = holdCalls((c, p) => p !== old && c.op === 'remote');
    void say({ gen: 'g2', description: offer(901) });
    expect(pc()).not.toBe(old); // rebuilt in the same tick
    const last = say({ gen: 'g2', candidate: candidate(901) });
    await h.advance(20);
    expect(ops(pc())).toEqual(['remote']);
    held.release();
    await last;
    expect(ops(pc())).toEqual(['remote', 'local', 'candidate']);
  });

  it('we rebuilt: waiting messages move over in order and are judged again, and the stuck call of the old one blocks nothing', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { h, pc, tag, say } = await alone('2');
    const old = pc();
    holdCalls((c, p) => p === old && c.op === 'remote'); // never released
    // Untagged, so the other side's tag is not known yet: the offer below has to wait instead of being followed at once.
    void say({ description: answer(900) });
    const stale = say({ gen: 'g1', to: tag(), description: answer(900) }); // meant for the old connection only
    void say({ gen: 'g2', description: offer(901) });
    const last = say({ gen: 'g2', candidate: candidate(901) });
    await h.advance(6100); // the connect watchdog builds a fresh connection
    expect(pc()).not.toBe(old);
    await stale;
    await last;
    expect(ops(pc()).slice(0, 3)).toEqual(['remote', 'local', 'candidate']);
    expect(pc().calls[0].desc?.sdp).toBe('fake:901:1'); // the old answer was not applied here
    expect(pc().received.has('901:1')).toBe(true);
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('a call the browser never finishes on the polite side does not hold up the other side\'s fresh offer', async () => {
    const { h, A, B } = makePair();
    expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull();
    const old = h.pc(B, A);
    holdCalls((_c, p) => p === old); // never released
    h.pc(A, B)?.restartIce();
    await h.advance(200); // A's restart offer reaches B, and B's browser is busy with it for good
    expect(old?.calls.at(-1)?.op).toBe('remote');
    expect(old?.calls.at(-1)?.result).toBeUndefined();
    h.setLinks(A, []);
    h.setLinks(A, [B]); // A builds a fresh connection and offers on it
    expect(await h.until(() => h.settled(A, B), 3000)).not.toBeNull(); // well before any 6 s check
    expect(h.pc(B, A)).not.toBe(old);
    expect(stats.firstOfferRollbacks).toBe(0);
  });

  it('the messages in front of that offer are settled and thrown away, and a late finish of the stuck call changes nothing', async () => {
    const { h, pc, say } = await alone('1');
    const old = pc();
    const held = holdCalls((_c, p) => p === old);
    void say({ gen: 'g1', description: offer(900) }); // busy for good
    let candidateSettled = false;
    void say({ gen: 'g1', candidate: candidate(900) }).then(() => (candidateSettled = true)); // waits behind it
    await h.advance(20);
    expect(candidateSettled).toBe(false);
    const last = say({ gen: 'g2', description: offer(901) });
    expect(candidateSettled || (await Promise.resolve(), candidateSettled)).toBe(true); // it belonged to the closed connection
    await last;
    const fresh = pc();
    expect(fresh).not.toBe(old);
    expect(ops(fresh)).toEqual(['remote', 'local']);
    expect(h.sent('answer')).toBe(1);
    held.release();
    await h.advance(200);
    expect(pc()).toBe(fresh);
    expect(ops(fresh).slice(0, 2)).toEqual(['remote', 'local']); // anything after is the fresh connection's own renegotiation
    expect(fresh.remoteDescription?.sdp).toBe('fake:901:1');
    expect(h.sent('answer')).toBe(1);
    expect(stats.created).toBe(2);
  });

  it('over the follows limit the offer is not followed: nothing more is built and the stuck connection stays', async () => {
    const { h, pc, say } = await alone('1');
    holdCalls((c) => c.op === 'remote'); // no connection ever finishes applying an offer
    void say({ gen: 'g1', description: offer(900) });
    for (let i = 2; i <= 6; i++) void say({ gen: `g${i}`, description: offer(900 + i) }); // five follows in a row
    expect(stats.created).toBe(6);
    const last = pc();
    let settled = false;
    void say({ gen: 'g7', description: offer(907) }).then(() => (settled = true));
    await h.advance(100);
    expect(stats.created).toBe(6);
    expect(pc()).toBe(last);
    expect(last.calls.filter((c) => c.op === 'remote').map((c) => c.desc?.sdp)).toEqual(['fake:906:1']);
    expect(settled).toBe(false); // it waits behind the stuck step, as before
  });

  it('a dropped link throws its waiting messages away, and a call it never finished does not block the next link', async () => {
    const { h, me, other, pc, say } = await alone('1');
    const old = pc();
    holdCalls((_c, p) => p === old); // never released
    void say({ gen: 'g1', description: offer(900) });
    const waiting = say({ gen: 'g1', candidate: candidate(900) });
    h.setLinks(me, []);
    await waiting; // nothing is left hanging on it
    h.setLinks(me, [other]);
    expect(ops(pc())).toEqual([]);
    await say({ gen: 'g2', description: offer(901) });
    expect(pc().remoteDescription?.sdp).toBe('fake:901:1');
    expect(h.sent('answer')).toBe(1);
  });

  it('a link that ends while an offer is being applied gets no answer', async () => {
    const { h, me, pc, say } = await alone('1');
    const old = pc();
    const t = h.t(me);
    // The other side's tracks are reported just before the offer is done: the link ends at that moment.
    t.onChange = () => {
      t.onChange = () => {};
      h.setLinks(me, []);
    };
    await say({ gen: 'g1', description: offer(900) });
    expect(old.calls).toEqual([expect.objectContaining({ op: 'remote', result: 'ok' })]);
    expect(h.sent('answer')).toBe(0);
  });
});
