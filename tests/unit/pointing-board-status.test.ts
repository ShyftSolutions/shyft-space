import { afterEach, describe, expect, it, vi } from 'vitest';
import { PointingBoard, STATUS_MS, statusText } from '../../src/pointing/board';
import { PointingClient } from '../../src/pointing/client';

describe('statusText', () => {
  const none = { refusal: null, note: null };
  it('is empty with nothing to say', () => {
    expect(statusText(none, 1000)).toBe('');
  });

  it('shows the last refusal for six seconds, in the server\'s words', () => {
    const s = { refusal: { text: 'It is not your turn.', at: 1000 }, note: null };
    expect(statusText(s, 1000 + STATUS_MS - 1)).toBe('It is not your turn.');
    expect(statusText(s, 1000 + STATUS_MS)).toBe('');
    expect(STATUS_MS).toBe(6000);
  });

  it('shows notes the same way, and the newer of the two wins', () => {
    const s = { refusal: { text: 'It is not your turn.', at: 1000 }, note: { text: 'Ana left the room: Ben is host until Ana is back', at: 2000 } };
    expect(statusText(s, 2500)).toBe('Ana left the room: Ben is host until Ana is back');
    expect(statusText({ ...s, refusal: { text: 'Too many changes at once.', at: 3000 } }, 3100)).toBe('Too many changes at once.');
  });
});

describe('the status line on the board follows the office clock', () => {
  afterEach(() => vi.useRealTimers());

  // A board with only what renderStatus uses: the status line, the client and the timer. The cast is the way to reach the private method
  // without building the whole board (it needs a page).
  const boardFor = (client: PointingClient) => {
    const status = { textContent: '', hidden: true };
    const board = Object.create(PointingBoard.prototype) as { status: typeof status; client: PointingClient; statusTimer: null; renderStatus(): void };
    board.status = status;
    board.client = client;
    board.statusTimer = null;
    return { board, status };
  };

  // `ahead` is how far this computer's clock is ahead of the office clock (negative: behind).
  it.each([[10_000], [-60_000], [0]])('a note shows for six seconds and then goes, with this computer %i ms ahead of the office', (ahead) => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    const client = new PointingClient({ send: () => {}, now: () => Date.now() - ahead });
    const { board, status } = boardFor(client);
    client.onMessage({ t: 'pointingNote', text: 'Ana left the room' } as never);
    board.renderStatus();
    expect(status.textContent).toBe('Ana left the room');
    expect(status.hidden).toBe(false);
    vi.advanceTimersByTime(STATUS_MS - 500);
    expect(status.textContent).toBe('Ana left the room');
    vi.advanceTimersByTime(600);
    expect(status.textContent).toBe('');
    expect(status.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
