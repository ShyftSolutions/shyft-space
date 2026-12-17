import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_LINE_QUIET_MS, MeshTransport, deviceHelp, deviceSupportError, shouldShowDeviceLine } from '../../src/media';
import { installFakeRtc, uninstallFakeRtc } from './fixtures/fake-rtc';

const MESSAGE =
  'Camera and microphone only work on a secure address (https). Ask whoever runs the office for an https link; on the computer that runs it, localhost works too. You can still chat and walk around.';

describe('camera and microphone on an insecure address', () => {
  it('plain http at a LAN address (no secure context, no mediaDevices) reports "insecure"', () => {
    expect(deviceSupportError({ isSecureContext: false, mediaDevices: undefined })).toBe('insecure');
  });

  it('a secure page without mediaDevices is also reported as insecure-style unavailable', () => {
    expect(deviceSupportError({ isSecureContext: true, mediaDevices: undefined })).toBe('insecure');
  });

  it('a secure page with getUserMedia is fine', () => {
    expect(deviceSupportError({ isSecureContext: true, mediaDevices: { getUserMedia: () => undefined } })).toBeUndefined();
  });

  it('says in plain words that a secure address is needed', () => {
    expect(deviceHelp('insecure')).toBe(MESSAGE);
  });

  it('keeps the other messages', () => {
    expect(deviceHelp('NotAllowedError')).toMatch(/blocked/);
    expect(deviceHelp('NotFoundError')).toMatch(/No camera or microphone/);
    expect(deviceHelp('TypeError')).toBe(MESSAGE);
    expect(deviceHelp(undefined)).toBe('Could not start your camera or microphone.');
  });
});

describe('the device-help line is not repeated', () => {
  it('shows the first line', () => {
    expect(shouldShowDeviceLine(undefined, 'insecure', 0)).toBe(true);
  });

  it('shows the secure-address line once when mic and camera are both refused, and again on a later click', () => {
    const last = { text: deviceHelp('insecure'), at: 0 };
    expect(shouldShowDeviceLine(last, 'insecure', 1000)).toBe(false);
    expect(shouldShowDeviceLine(last, 'TypeError', 1000)).toBe(false);
    expect(shouldShowDeviceLine(last, 'insecure', DEVICE_LINE_QUIET_MS)).toBe(true);
    expect(shouldShowDeviceLine(last, 'insecure', 10 * 60_000)).toBe(true);
  });

  it('does not repeat another line within the quiet time, but does after it', () => {
    const last = { text: deviceHelp('NotAllowedError'), at: 0 };
    expect(shouldShowDeviceLine(last, 'NotAllowedError', 1000)).toBe(false);
    expect(shouldShowDeviceLine(last, 'NotAllowedError', DEVICE_LINE_QUIET_MS)).toBe(true);
  });

  it('shows a different line straight away', () => {
    const last = { text: deviceHelp('NotAllowedError'), at: 0 };
    expect(shouldShowDeviceLine(last, 'NotFoundError', 1000)).toBe(true);
  });
});

describe('the microphone asks for clean sound', () => {
  let media: MeshTransport;
  let info: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    installFakeRtc({ media: true });
    info = [];
    vi.spyOn(console, 'info').mockImplementation((...args) => void info.push(args.map(String).join(' ')));
    media = new MeshTransport();
  });

  afterEach(() => {
    media.close();
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    uninstallFakeRtc();
  });

  /** The next microphone is opened with these settings reported by its track (undefined: a track without `getSettings`). */
  function micReports(settings: (() => unknown) | undefined) {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    return vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(async (c) => {
      const stream = await open(c);
      for (const t of stream.getTracks()) Object.assign(t, { getSettings: settings });
      return stream;
    });
  }

  it('names echo removal, noise removal and level control as plain wishes, so a browser without one still opens it', async () => {
    const asked = micReports(undefined);
    expect(await media.setLocal({ mic: true, cam: false })).toEqual({ ok: true });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  });

  it('says what was granted, once, with the debug flag on', async () => {
    micReports(() => ({ echoCancellation: true, noiseSuppression: false, deviceId: 'secret-id' }));
    media.debugTimings = true;
    await media.setLocal({ mic: true, cam: false });
    expect(info).toEqual(['[calldebug] Microphone granted: echoCancellation on, noiseSuppression off, autoGainControl not reported']);
  });

  it('says nothing without the debug flag', async () => {
    const settings = vi.fn(() => ({ echoCancellation: true }));
    micReports(settings);
    await media.setLocal({ mic: true, cam: false });
    expect(info).toEqual([]);
    expect(settings).not.toHaveBeenCalled();
  });

  it.each([
    ['a track without getSettings', undefined],
    ['a getSettings that throws', () => { throw new Error('no settings'); }],
  ])('opens the microphone all the same with %s', async (_name, settings) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    micReports(settings);
    media.debugTimings = true;
    expect(await media.setLocal({ mic: true, cam: false })).toEqual({ ok: true });
    expect(media.local().mic).toBe(true);
  });

  it('opens the microphone all the same when the debug panel or the console fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    micReports(() => ({ echoCancellation: true }));
    media.debugTimings = true;
    media.onTimings = () => {
      throw new Error('broken panel');
    };
    vi.spyOn(console, 'info').mockImplementation(() => {
      throw new Error('broken console');
    });
    expect(await media.setLocal({ mic: true, cam: false })).toEqual({ ok: true });
    expect(media.local().mic).toBe(true);
    expect(media.callTimings().micMs).not.toBeNull();
  });
});
