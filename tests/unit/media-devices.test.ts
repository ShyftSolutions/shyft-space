import { describe, expect, it } from 'vitest';
import { DEVICE_LINE_QUIET_MS, deviceHelp, deviceSupportError, shouldShowDeviceLine } from '../../src/media';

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
