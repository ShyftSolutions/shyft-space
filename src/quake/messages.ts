// What the game's frame and our page say to each other. The frame is a locked-down page of its own (server/quake-frame/play.js is
// the other end), so everything it sends is treated as untrusted: only the exact shapes below get through.

/** A message from the frame, read and checked. A save keeps its raw name and text: the caller checks it (shared/quake.ts checkSave) and tells the person. */
export type GameMessage =
  | { kind: 'ready' }
  | { kind: 'running' }
  | { kind: 'quit' }
  | { kind: 'back' }
  | { kind: 'left' }
  | { kind: 'failed'; text: string }
  | { kind: 'save'; name: string; text: string };

/** The longest reason a `failed` message may carry (play.js cuts it to this). */
export const MAX_FAILED_TEXT = 300;

/** The part of a `message` event that is read; a real MessageEvent fits. */
export interface FrameEvent {
  source: unknown;
  origin: string;
  data: unknown;
}

/**
 * Reads one message. It counts only when it comes from our own frame (`source`) and from its opaque origin ('null': the frame is
 * sandboxed without allow-same-origin, so no page of ours can have that origin). Anything else is null.
 */
export function readGameMessage(event: FrameEvent, frameWindow: unknown): GameMessage | null {
  return fromFrameWindow(event, frameWindow) ? readShape(event.data) : null;
}

/** Whether a window message comes from our own frame's window and from its opaque origin. */
export function fromFrameWindow(event: FrameEvent, frameWindow: unknown): boolean {
  return frameWindow !== null && frameWindow !== undefined && event.source === frameWindow && event.origin === 'null';
}

/** The shape check alone: one of the seven messages the game's page sends, or null. */
export function readShape(d: unknown): GameMessage | null {
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return null;
  const m = d as Record<string, unknown>; // a plain object by the check above; every field is tested before it is used
  switch (m.quake) {
    case 'ready':
    case 'running':
    case 'quit':
    case 'back':
    case 'left':
      return { kind: m.quake };
    case 'failed':
      return typeof m.text === 'string' && m.text.length <= MAX_FAILED_TEXT ? { kind: 'failed', text: m.text } : null;
    case 'save':
      return typeof m.name === 'string' && typeof m.text === 'string' ? { kind: 'save', name: m.name, text: m.text } : null;
    default:
      return null;
  }
}

/** The one message we send the frame: the files and the saves, once, after its `ready`. */
export interface StartMessage {
  quake: 'start';
  wasm: ArrayBuffer;
  engine: ArrayBuffer;
  files: Record<string, ArrayBuffer>;
  saves: Record<string, string>;
}

/**
 * The start message and the list of things to hand over with it (they move to the frame: this page no longer has them): the buffers, and
 * the frame's end of the private line (`port`), which the frame needs to take the message for a start.
 */
export function startMessage(
  game: { wasm: ArrayBuffer; engine: ArrayBuffer; files: Record<string, ArrayBuffer> },
  saves: Record<string, string>,
  port: MessagePort,
): { message: StartMessage; transfer: Transferable[] } {
  const { wasm, engine, files } = game;
  return { message: { quake: 'start', wasm, engine, files, saves }, transfer: [wasm, engine, ...Object.values(files), port] };
}
