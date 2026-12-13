export class Unreachable extends Error {}
export interface OpenDef {
  label: string;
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
  enter(g: any): Promise<void>;
  live?(g: any): Promise<boolean>;
}
export const OPEN_ORDER: string[];
export const OPENS: Record<string, OpenDef>;
export const WHERES: WhereDef[];
export const INTENDED: [string, string, string][];
export function reset(g: any): Promise<void>;
export function statesFor(where: Pick<WhereDef, 'opens'> & Partial<WhereDef>, only?: string[]): { id: string; opens: string[] }[];
export function selectWheres(only: string[], all: boolean): WhereDef[];
