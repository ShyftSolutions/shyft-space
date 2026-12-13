export type Level = 'BLOCKER' | 'MAJOR' | 'MINOR' | 'NOTE';
export interface Box { x: number; y: number; w: number; h: number }
export interface Piece { id: string; box: Box; fullScreen?: boolean; beneath?: boolean; source?: 'uicheck' | 'estimate' }
export interface Control { id: string; piece: string; box: Box; centreCovered?: boolean; partCovered?: boolean; coveredBy?: string }
export interface MeasuredState {
  viewport: { w: number; h: number };
  pieces: Piece[];
  pairTop?: Record<string, string>;
  controls?: Control[];
  errors?: string[];
  cut?: { id: string; piece?: string }[];
  unknownFixed?: string[];
}
export interface Finding { level: Level; rule: string; a: string; b?: string; px?: number; text: string }
export interface Group extends Finding { key: string; window?: string; state?: string; states: string[]; pictures: string[]; picture?: string }

export const LEVELS: Level[];
export const FAILING: Level[];
export const MIN_GAP: number;
export const MAJOR_SHARE: number;
export const MIN_TARGET: number;
export function worse(a: Level, b: Level): Level;
export function area(b: Box): number;
export function intersect(a: Box, b: Box): Box | null;
export function overlapShare(a: Box, b: Box): number;
export function gapBetween(a: Box, b: Box): number;
export function offscreen(b: Box, vw: number, vh: number): { share: number; centre: boolean };
export interface IntendedWhen { when?: string }
export type Intended = [string, string, string?, IntendedWhen?];
export function isIntended(intended: Intended[] | undefined, a: string, b: string, matched?: Iterable<string>): boolean;
export function judge(state: MeasuredState, intended?: Intended[], matched?: Iterable<string>): Finding[];
export function findingKey(f: Pick<Finding, 'rule' | 'a' | 'b'>, windowName: string | undefined): string;
export function groupFindings(list: (Finding & { window?: string; state?: string; picture?: string })[]): Group[];
export type Known = Map<string, Level | null>;
export function parseKnown(text: string): Known;
export function isKnown(group: Pick<Group, 'key' | 'level'>, known: Known | Set<string>): boolean;
export function splitKnown(groups: Group[], known: Known | Set<string>): { fresh: Group[]; known: Group[] };
export function knownEntries(groups: Pick<Group, 'key' | 'level'>[]): { key: string; level: Level }[];
export function failsRun(groups: Pick<Group, 'level'>[]): boolean;
export function pairsOf<T>(ids: T[]): [T, T][];
export const MAX_REENTRIES: number;
export function afterPhaseEnd(strikes: number, added: number, max?: number): { strikes: number; giveUp: boolean };
export interface HudNode { id: string; tagName: string; className?: unknown; dataset?: Record<string, string | undefined>; children: Iterable<HudNode> }
export function hudPieces<T extends HudNode>(children: Iterable<T>, isFlash?: (el: T) => boolean, hasBox?: (el: T) => boolean): [T, string][];
export type Rect4 = [number, number, number, number];
export interface TilePoint { x: number; y: number }
export function inRects(rects: Rect4[], p: TilePoint): boolean;
export function walkableTilesNear(world: { w: number; h: number; block: ArrayLike<number> }, rects: Rect4[], target: TilePoint): TilePoint[];
export interface CanvasBox extends Box { id: string }
export function addCanvasPieces(state: MeasuredState, boxes: CanvasBox[] | null | undefined, fallbackMinimap: Box | null): MeasuredState;
