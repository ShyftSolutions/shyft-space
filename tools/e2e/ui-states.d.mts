export class Unreachable extends Error {}
export interface OpenDef {
  label: string;
  /** The bar button that toggles it (a selector), when it has one. */
  button?: string;
  probe: { sel: string; min?: number };
  needs?: string[];
  isOpen(g: any): Promise<boolean>;
  open(g: any): Promise<void>;
  close(g: any): Promise<void>;
}
export interface WhereDef {
  id: string;
  label: string;
  group?: string;
  quick?: boolean;
  opens: string[];
  /** Opens the place does not let open (build mode holds the side slot). */
  refuses?: string[];
  enter(g: any): Promise<void>;
  live?(g: any): Promise<boolean>;
  /** A `--full` run also measures this place at PHONE_SIZE. */
  phone?: boolean;
  /** In a match: the bar is the slim one (SLIM_BAR_BUTTONS only). */
  slim?: boolean;
}
export const OPEN_ORDER: string[];
export const OPENS: Record<string, OpenDef>;
export const WHERES: WhereDef[];
export const INTENDED: [string, string, string, { when?: string }?][];
export function reset(g: any): Promise<void>;
export function statesFor(where: Pick<WhereDef, 'opens'> & Partial<WhereDef>, only?: string[]): { id: string; opens: string[] }[];
export function selectWheres(only: string[], all: boolean): WhereDef[];
export const QUICK_SIZES: [number, number][];
export const FULL_SIZES: [number, number][];
export const PHONE_SIZE: [number, number];
export function sizesFor(where: Pick<WhereDef, 'phone'>, full: boolean): [number, number][];
export const SIDE_PANELS: string[];
/** The bar's buttons (ids, no #) while you are in a match. */
export const SLIM_BAR_BUTTONS: string[];
export function leaveBuild(g: any): Promise<void>;
/** Opens the large view of your own share from the call panel: waits for a steady Open button, clicks, retries once (flagging it). */
export function openLargeShare(g: any): Promise<void>;
export function refusedOpens(where: { refuses?: string[] }, ids: string[]): string[];
export function deskUnder(world: any, p: { x: number; y: number }): any;
export function inSameTalk(world: any, p: { x: number; y: number }, q: { x: number; y: number }, range?: number): boolean;
export function spotsNear(world: any, p: { x: number; y: number }, range?: number): { x: number; y: number; d: number }[];
