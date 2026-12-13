import { describe, expect, it } from 'vitest';
import { deviceHelp, deviceSupportError } from '../../src/media';

const MESSAGE =
  'Camera and microphone only work on a secure address: open the office with https, or on this computer at localhost. You can still chat and walk around.';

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
