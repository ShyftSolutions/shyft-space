/** Said on a plain http address, where browsers offer no camera or microphone. */
const SECURE_ADDRESS_HELP =
  'Camera and microphone only work on a secure address (https). Ask whoever runs the office for an https link; on the computer that runs it, localhost works too. You can still chat and walk around.';

/** What to tell someone whose camera or microphone could not start (`error` is the getUserMedia error name, or 'insecure'). */
export function deviceHelp(error?: string): string {
  if (error === 'insecure' || error === 'TypeError') return SECURE_ADDRESS_HELP;
  if (error === 'NotAllowedError') {
    return 'Camera or microphone access is blocked. Allow it in your browser site settings (the icon by the address bar) and try again. You can still chat and stay in the conversation.';
  }
  if (error === 'NotFoundError') return 'No camera or microphone was found. You can still chat and stay in the conversation.';
  return 'Could not start your camera or microphone.';
}

/**
 * Adds the help line to the chat unless it is already the last line there (turning on the mic and then the camera
 * while both are blocked gives the same message twice). Returns whether a line was added.
 */
export function postDeviceHelp(error: string | undefined, lastLine: string | undefined, add: (text: string) => void): boolean {
  const text = deviceHelp(error);
  if (lastLine === text) return false;
  add(text);
  return true;
}
