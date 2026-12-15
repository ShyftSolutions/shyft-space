import { describe, expect, it } from 'vitest';
import type { PlayerStatus } from '../../shared/protocol';
import { devicesOff } from '../../shared/status';
import { createStatusDevices } from '../../src/status-devices';

const AVAILABLE: PlayerStatus = { kind: 'available' };
const DND: PlayerStatus = { kind: 'dnd' };
const LUNCH: PlayerStatus = { kind: 'busy', preset: 'lunch' };
const AWAY: PlayerStatus = { kind: 'busy', preset: 'away' };

/** The page as the module sees it: wanted devices that really are on once set, a status, one question at a time. */
function setup(on: { mic?: boolean; cam?: boolean } = {}) {
  const page = {
    status: AVAILABLE,
    mic: on.mic ?? false,
    cam: on.cam ?? false,
    asked: 0,
    closed: 0,
    away: 0,
    announced: 0,
    restore: null as (() => void) | null,
  };
  const onChange = createStatusDevices({
    wanted: () => ({ mic: page.mic, cam: page.cam }),
    setWanted: (mic, cam) => {
      page.mic = mic;
      page.cam = cam;
    },
    status: () => page.status,
    ask: (restore) => {
      page.asked++;
      page.restore = restore;
    },
    closeAsk: () => {
      page.closed++;
      page.restore = null;
    },
    awayNotice: () => page.away++,
    reallyOn: () => ({ mic: page.mic, cam: page.cam }),
    announce: () => page.announced++,
  });
  /** What setMyStatus does: the new status is already in place when the module is called. */
  const change = (status: PlayerStatus, byMe = false) => {
    const wasOff = devicesOff(page.status);
    page.status = status;
    onChange(wasOff, status, { byMe });
  };
  return { page, change };
}

describe('status devices: the fault (Do Not Disturb while asked)', () => {
  for (const [name, on] of [['mic', { mic: true }], ['camera', { cam: true }], ['both', { mic: true, cam: true }]] as const) {
    for (const [awayName, away] of [['Lunch', LUNCH], ['Away', AWAY]] as const) {
      it(`${name} on, ${awayName} runs out, asked, Do Not Disturb, "Turn back on" opens nothing and the question is closed`, () => {
        const { page, change } = setup(on);
        change(away);
        expect(page).toMatchObject({ mic: false, cam: false });
        change(AVAILABLE); // ran out
        expect(page.asked).toBe(1);
        const restore = page.restore!;
        const closedBefore = page.closed;
        change(DND);
        expect(page.closed).toBe(closedBefore + 1);
        expect(page.restore).toBeNull();
        restore(); // a kept click handler
        expect(page).toMatchObject({ mic: false, cam: false });
      });
    }
  }

  it('the same with Do Not Disturb first and an away status second', () => {
    const { page, change } = setup({ mic: true });
    change(DND);
    change(AVAILABLE);
    const restore = page.restore!;
    const closedBefore = page.closed;
    change(LUNCH);
    expect(page.closed).toBe(closedBefore + 1);
    expect(page.restore).toBeNull();
    restore();
    expect(page).toMatchObject({ mic: false, cam: false });
  });
});

describe('status devices: as before', () => {
  it('asked, no new status, click: the same devices come back', () => {
    const { page, change } = setup({ mic: true });
    change(LUNCH);
    change(AVAILABLE);
    expect(page.asked).toBe(1);
    expect(page.mic).toBe(false);
    page.restore!();
    expect(page).toMatchObject({ mic: true, cam: false });
  });

  it('you pick another status yourself: devices come back at once, nothing is asked', () => {
    const { page, change } = setup({ mic: true, cam: true });
    change(LUNCH);
    change(AVAILABLE, true);
    expect(page).toMatchObject({ mic: true, cam: true, asked: 0 });
  });

  it('Do Not Disturb, Lunch, Available by you: what was on before comes back', () => {
    const { page, change } = setup({ mic: true });
    change(DND);
    change(LUNCH);
    change(AVAILABLE, true);
    expect(page).toMatchObject({ mic: true, cam: false, asked: 0 });
  });

  it('the away notice shows for an away status, not for Do Not Disturb', () => {
    const a = setup();
    a.change(DND);
    expect(a.page.away).toBe(0);
    const b = setup();
    b.change(AWAY);
    expect(b.page.away).toBe(1);
  });

  it('nothing was on: nothing is asked', () => {
    const { page, change } = setup();
    change(LUNCH);
    change(AVAILABLE);
    expect(page.asked).toBe(0);
  });
});

describe('status devices: the safety net', () => {
  it('a devices-off status ends while a device is really on: announced once', () => {
    const { page, change } = setup();
    change(DND);
    page.mic = true; // another tab, or the question's button, got it open
    change(AVAILABLE);
    expect(page.announced).toBe(1);
  });

  it('a camera that is really on is announced too', () => {
    const { page, change } = setup();
    change(LUNCH);
    page.cam = true;
    change(AVAILABLE, true);
    expect(page.announced).toBe(1);
  });

  it('both off: nothing is announced', () => {
    const { page, change } = setup({ mic: true });
    change(LUNCH);
    change(AVAILABLE);
    expect(page.announced).toBe(0);
  });

  it('a status that does not end a devices-off status announces nothing', () => {
    const { page, change } = setup({ mic: true });
    change({ kind: 'busy' });
    change(AVAILABLE);
    expect(page.announced).toBe(0);
  });
});
