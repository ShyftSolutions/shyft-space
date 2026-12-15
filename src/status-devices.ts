import type { PlayerStatus } from '../shared/protocol';
import { devicesOff } from '../shared/status';

/** What the device rules of a status change need from the page. */
export interface StatusDevicesDeps {
  /** The mic and camera we want on. */
  wanted(): { mic: boolean; cam: boolean };
  /** Sets the wanted devices and applies them. */
  setWanted(mic: boolean, cam: boolean): void;
  /** The status we have right now. */
  status(): PlayerStatus;
  /** The devices that really are on (what the page tells the others). */
  reallyOn(): { mic: boolean; cam: boolean };
  /** Tells the server our real devices, after any status message already on its way. */
  announce(): void;
  /** Shows the "turn back on?" question; `restore` is the "Turn back on" button. */
  ask(restore: () => void): void;
  /** Closes the question again. */
  closeAsk(): void;
  /** The notice that devices stay off while away. */
  awayNotice(): void;
}

/**
 * The device side of a status change (Constitution III). A status that turns devices off switches the mic and camera off
 * and remembers what was on. When it ends, devices come back at once only if we picked the new status ourselves (`byMe`);
 * if it ran out or changed elsewhere they stay off and we are asked, and the question closes if a devices-off status starts.
 */
export function createStatusDevices(d: StatusDevicesDeps) {
  /** The devices we had on when a status turned them off, so choosing a new status can bring them back. */
  let savedMic = false;
  let savedCam = false;
  return function onStatusChange(wasOff: boolean, status: PlayerStatus, opts: { byMe?: boolean } = {}) {
    const isOff = devicesOff(status);
    if (isOff && !wasOff) {
      const { mic, cam } = d.wanted();
      savedMic = mic;
      savedCam = cam;
      if (mic || cam) d.setWanted(false, false);
      d.closeAsk(); // a question about the status that just ended no longer applies
      if (status.kind !== 'dnd') d.awayNotice();
    } else if (!isOff && wasOff && (savedMic || savedCam)) {
      const [mic, cam] = [savedMic, savedCam];
      savedMic = savedCam = false;
      const restore = () => {
        if (!devicesOff(d.status())) d.setWanted(mic, cam);
      };
      if (opts.byMe) restore();
      else d.ask(restore);
    } else if (!isOff && wasOff) {
      savedMic = savedCam = false;
    }
    // Whatever the page opened meanwhile must not stay hidden from the others.
    if (wasOff && !isOff) {
      const on = d.reallyOn();
      if (on.mic || on.cam) d.announce();
    }
  };
}
