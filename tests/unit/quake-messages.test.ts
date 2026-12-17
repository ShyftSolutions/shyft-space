import { describe, expect, it } from 'vitest';
import { QUAKE_ENGINE_PATHS } from '../../shared/quake';
import { backKeyLabel, isBackKey, isMacPlatform, officeKeysQuiet } from '../../src/quake/keys';
import { fromFrameWindow, readGameMessage, readShape, startMessage } from '../../src/quake/messages';

const frame = { name: 'the frame' };
const ev = (data: unknown, over: { source?: unknown; origin?: string } = {}) => ({ source: frame, origin: 'null', data, ...over });

describe('readGameMessage', () => {
  it('accepts the four plain messages from our frame', () => {
    for (const kind of ['ready', 'running', 'quit', 'back', 'left'] as const) expect(readGameMessage(ev({ quake: kind }), frame)).toEqual({ kind });
  });

  it('accepts failed with a text of at most 300 characters, not more', () => {
    expect(readGameMessage(ev({ quake: 'failed', text: 'x'.repeat(300) }), frame)).toEqual({ kind: 'failed', text: 'x'.repeat(300) });
    expect(readGameMessage(ev({ quake: 'failed', text: 'x'.repeat(301) }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'failed' }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'failed', text: 5 }), frame)).toBeNull();
  });

  it('returns a save with its raw name and text, leaving the checking to the caller', () => {
    expect(readGameMessage(ev({ quake: 'save', name: 'fte/s0.sav', text: 'abc' }), frame)).toEqual({ kind: 'save', name: 'fte/s0.sav', text: 'abc' });
    expect(readGameMessage(ev({ quake: 'save', name: '../../x', text: '☃' }), frame)).toEqual({ kind: 'save', name: '../../x', text: '☃' });
    expect(readGameMessage(ev({ quake: 'save', name: 'fte/s0.sav' }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'save', name: 7, text: 'a' }), frame)).toBeNull();
  });

  it('refuses a message from another window, or from any origin but the opaque one', () => {
    expect(readGameMessage(ev({ quake: 'back' }, { source: window_() }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'back' }, { origin: 'https://office.example' }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'back' }, { origin: '' }), frame)).toBeNull();
    expect(readGameMessage(ev({ quake: 'back' }, { source: null }), frame)).toBeNull();
  });

  it('refuses everything when there is no frame (closed, or not loaded yet)', () => {
    expect(readGameMessage(ev({ quake: 'back' }, { source: null }), null)).toBeNull();
    expect(readGameMessage(ev({ quake: 'back' }, { source: undefined }), undefined)).toBeNull();
  });

  it('ignores junk', () => {
    for (const data of [null, undefined, 'back', 3, [], [{ quake: 'back' }], {}, { quake: 'start' }, { quake: 'BACK' }, { quake: ['back'] }, { kind: 'back' }]) {
      expect(readGameMessage(ev(data), frame), JSON.stringify(data)).toBeNull();
    }
  });
});

describe('the checks of readGameMessage, taken apart', () => {
  it('the shape check alone knows the seven messages and nothing else', () => {
    expect(readShape({ quake: 'save', name: 'fte/a.sav', text: 'x' })).toEqual({ kind: 'save', name: 'fte/a.sav', text: 'x' });
    expect(readShape({ quake: 'left' })).toEqual({ kind: 'left' });
    expect(readShape({ quake: 'failed', text: 'x'.repeat(301) })).toBeNull();
    expect(readShape(null)).toBeNull();
    expect(readShape({ quake: 'start' })).toBeNull();
  });
  it('the source check alone wants our window and the opaque origin', () => {
    expect(fromFrameWindow(ev({}), frame)).toBe(true);
    expect(fromFrameWindow(ev({}, { origin: 'https://x.example' }), frame)).toBe(false);
    expect(fromFrameWindow(ev({}, { source: {} }), frame)).toBe(false);
    expect(fromFrameWindow(ev({}), null)).toBe(false);
  });
});

describe('startMessage', () => {
  it('lists every buffer to hand over, and names no address', () => {
    const wasm = new ArrayBuffer(4);
    const engine = new ArrayBuffer(5);
    const a = new ArrayBuffer(2);
    const b = new ArrayBuffer(3);
    const files = { [QUAKE_ENGINE_PATHS['pak0.pak']]: a, [QUAKE_ENGINE_PATHS['pak1.pak']]: b };
    const { port1, port2 } = new MessageChannel();
    const { message, transfer } = startMessage({ wasm, engine, files }, { 'fte/s0.sav': 'x' }, port2);
    expect(message).toEqual({ quake: 'start', wasm, engine, files, saves: { 'fte/s0.sav': 'x' } });
    expect(transfer).toEqual([wasm, engine, a, b, port2]); // the frame's end of the private line goes with it
    port1.close();
  });
});

describe('the way back', () => {
  const key = { code: 'Backspace', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false };
  it('is Ctrl+Backspace and nothing else', () => {
    expect(isBackKey(key)).toBe(true);
    expect(isBackKey({ ...key, ctrlKey: false })).toBe(false);
    expect(isBackKey({ ...key, shiftKey: true })).toBe(false);
    expect(isBackKey({ ...key, altKey: true })).toBe(false);
    expect(isBackKey({ ...key, metaKey: true })).toBe(false);
    expect(isBackKey({ ...key, code: 'Escape' })).toBe(false);
  });

  it('is named Delete on a Mac, where the same key is labelled so', () => {
    expect(backKeyLabel(false)).toBe('Ctrl+Backspace');
    expect(backKeyLabel(true)).toBe('Ctrl+Delete');
    expect(isMacPlatform('MacIntel')).toBe(true);
    expect(isMacPlatform('iPhone')).toBe(true);
    expect(isMacPlatform('Win32')).toBe(false);
    expect(isMacPlatform('Linux x86_64')).toBe(false);
  });
});

describe('the office keys stay quiet', () => {
  it('while the game or the studio is open, and not otherwise', () => {
    expect(officeKeysQuiet({ quakeOpen: true, studioOpen: false })).toBe(true);
    expect(officeKeysQuiet({ quakeOpen: false, studioOpen: true })).toBe(true);
    expect(officeKeysQuiet({ quakeOpen: false, studioOpen: false })).toBe(false);
  });
});

function window_() {
  return { name: 'another window' };
}
