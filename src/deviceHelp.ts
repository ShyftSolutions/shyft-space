/** What to tell someone whose camera or microphone could not start (`error` is the getUserMedia error name). */
export function deviceHelp(error?: string) {
  if (error === 'NotAllowedError') {
    return 'Camera or microphone access is blocked. Allow it in your browser site settings (the icon by the address bar) and try again. You can still chat and stay in the conversation.';
  }
  if (error === 'NotFoundError') return 'No camera or microphone was found. You can still chat and stay in the conversation.';
  if (error === 'TypeError') return 'Camera and microphone need a secure connection (https, or localhost).';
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
