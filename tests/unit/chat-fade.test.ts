import { describe, expect, it } from 'vitest';
import { CHAT_CLOSE_MS, CHAT_FADE_MS, chatIdle } from '../../src/chat-fade';

const idle = (o: Partial<Parameters<typeof chatIdle>[0]>) => chatIdle({ open: false, idleMs: 0, held: false, typed: false, ...o });

describe('the closed chat preview', () => {
  it('shows for ten seconds after the last new line, then fades', () => {
    expect(idle({ idleMs: 0 }).faded).toBe(false);
    expect(idle({ idleMs: CHAT_FADE_MS - 1 }).faded).toBe(false);
    expect(idle({ idleMs: CHAT_FADE_MS }).faded).toBe(true);
  });
  it('stays while the pointer is over it or the focus is inside', () => {
    expect(idle({ idleMs: CHAT_FADE_MS * 5, held: true }).faded).toBe(false);
  });
  it('never asks to close, as it is closed', () => {
    expect(idle({ idleMs: CHAT_CLOSE_MS * 5 }).close).toBe(false);
  });
});

describe('the open chat', () => {
  const open = (o: Partial<Parameters<typeof chatIdle>[0]>) => idle({ open: true, ...o });
  it('closes after 45 seconds of nothing', () => {
    expect(open({ idleMs: CHAT_CLOSE_MS - 1 }).close).toBe(false);
    expect(open({ idleMs: CHAT_CLOSE_MS }).close).toBe(true);
  });
  it('never closes while something is typed, or while the pointer is over it', () => {
    expect(open({ idleMs: CHAT_CLOSE_MS * 10, typed: true }).close).toBe(false);
    expect(open({ idleMs: CHAT_CLOSE_MS * 10, held: true }).close).toBe(false);
  });
  it('is never faded', () => {
    expect(open({ idleMs: CHAT_CLOSE_MS * 10 }).faded).toBe(false);
  });
});
