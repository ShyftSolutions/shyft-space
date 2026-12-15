// What the office does with a key while the Pointing board is open.
//   close  - the board closes (Esc, P); an open dialog inside the board takes Esc first
//   office - the office handles it as usual (M mic, C camera, V view)
//   board  - the office ignores it and the browser does its normal thing, so Tab moves focus inside the board and nothing walks

export type BoardKeyAction = 'close' | 'office' | 'board';

export interface BoardKeyEvent {
  code: string;
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

export function boardKey(e: BoardKeyEvent): BoardKeyAction {
  // Ctrl, Alt or Meta make a browser shortcut (Ctrl+P prints): never ours.
  if (e.metaKey || e.ctrlKey || e.altKey) return 'board';
  if (e.key === 'Escape' || e.code === 'Escape' || e.code === 'KeyP') return 'close';
  if (e.code === 'KeyM' || e.code === 'KeyC' || e.code === 'KeyV') return 'office';
  return 'board';
}
