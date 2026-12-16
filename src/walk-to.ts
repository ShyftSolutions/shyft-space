// "Go to" walker: turns the route from shared/path.ts into a direction for each frame, and guards every step.
// Pure state, no DOM. The caller (main.ts update()) feeds `dir` into the ordinary movement path, so the server
// still checks every step. See shared/path.ts for the route rules (rooms and desks I may not enter are walls).
import {
  REPLAN_MOVE,
  REPLAN_MS,
  findPath,
  smoothPath,
  walkRules,
  type Point,
  type WalkContext,
  type WalkOffice,
  type WalkRules,
} from '../shared/path';

/** Why a walk ended by itself. `door` = the target is in a room or at a desk I may not enter yet (offer Go in). */
export type WalkEndReason = 'arrived' | 'door' | 'noPath' | 'stuck' | 'left' | 'gone' | 'timeout';
/** Why the caller stopped a walk. */
export type WalkCancel = 'key' | 'esc' | 'teleport' | 'correct' | 'build' | 'refused' | 'stop';

/** A walk gives up after this long (a background tab stops the frame loop, so the clock ends it on return). */
export const WALK_TIMEOUT_MS = 60_000;
/** No progress for this long → plan again once, then end `stuck`. */
export const STUCK_MS = 1000;
const STUCK_MOVE = 0.2;
/** A waypoint counts as reached this close. */
const REACHED = 0.08;

export interface WalkFrame {
  /** My position now. */
  me: Point;
  /** The target's server position (tx, ty, not the eased one); undefined = they left. */
  target: Point | undefined;
  /** A clock in ms (injected, so tests need no timers). */
  now: number;
  /** This frame's office snapshot. */
  office?: WalkOffice | null;
}

/**
 * What to do this frame: `dir` is a unit direction (speed-free, the caller multiplies by its speed and dt) and
 * `maxDist` the most to move so the body does not pass the waypoint; `end` = the walk is over; null = no walk.
 */
export type WalkStep = { dir: Point; maxDist: number } | { end: WalkEndReason; moved: boolean } | null;

/** The facing `angle` turned toward `heading` by at most `maxStep` radians, the short way round. */
export function turnToward(angle: number, heading: number, maxStep: number): number {
  const diff = Math.atan2(Math.sin(heading - angle), Math.cos(heading - angle));
  return Math.abs(diff) <= maxStep ? angle + diff : angle + Math.sign(diff) * maxStep;
}

/** True when a pointer-lock mouse move actually turns the view; a move of 0,0 must not pause the walk's auto-turn. */
export function turnsView(movementX: number, movementY: number): boolean {
  return movementX !== 0 || movementY !== 0;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class WalkTo {
  private id: string | null = null;
  private goInContext: WalkContext | null = null;
  private memberId: string | undefined;
  private startedAt = 0;
  private route: Point[] = [];
  private idx = 1;
  private plannedTarget: Point | null = null;
  private plannedContext: string | null = null;
  private lastPlanAt = 0;
  private forcePlan = false;
  private lastTarget: Point | null = null;
  private mark: Point | null = null;
  private markAt = 0;
  private stuckReplans = 0;
  private refusals = 0;
  private pendingEnd: WalkEndReason | null = null;
  private movedAny = false;
  /** How many times a route was planned since `start` (for tests and tuning). */
  plans = 0;

  /** Person id being walked to, null when idle. */
  get targetId(): string | null {
    return this.id;
  }
  get active(): boolean {
    return this.id !== null;
  }
  /** The room or desk Go in was given for, or null: only that one may be entered, while the target is in it. */
  get goIn(): WalkContext | null {
    return this.goInContext;
  }
  /** The current smoothed route (for tests). */
  get currentRoute(): readonly Point[] {
    return this.route;
  }

  /** Starts (or re-targets) a walk to `targetId`. A second call replaces the first. */
  start(targetId: string, now: number, opts: { goIn?: WalkContext | null; memberId?: string } = {}): void {
    this.id = targetId;
    this.goInContext = opts.goIn ?? null;
    this.memberId = opts.memberId;
    this.startedAt = now;
    this.route = [];
    this.idx = 1;
    this.plannedTarget = null;
    this.plannedContext = null;
    this.forcePlan = true;
    this.lastTarget = null;
    this.mark = null;
    this.stuckReplans = 0;
    this.refusals = 0;
    this.pendingEnd = null;
    this.movedAny = false;
    this.plans = 0;
  }

  /** The caller ends the walk (a key, a teleport, a correction, Build...). The next `step` returns null. */
  cancel(_reason: WalkCancel): void {
    this.id = null;
    this.route = [];
    this.pendingEnd = null;
  }

  /** The world or the office changed: plan again at the next frame. */
  replan(): void {
    if (this.id) this.forcePlan = true;
  }

  private rules(me: Point, target: Point | undefined, office: WalkOffice | null | undefined): WalkRules {
    return walkRules({ me, target, meMemberId: this.memberId, office, goIn: this.goInContext });
  }

  private finish(reason: WalkEndReason): WalkStep {
    const moved = this.movedAny;
    this.id = null;
    this.route = [];
    this.pendingEnd = null;
    return { end: reason, moved };
  }

  step(f: WalkFrame): WalkStep {
    if (!this.id) return null;
    if (this.pendingEnd) return this.finish(this.pendingEnd);
    const { me, target, now } = f;
    if (now - this.startedAt >= WALK_TIMEOUT_MS) return this.finish('timeout');
    // Missing here only means the people list was cleared (a lost connection); a person who really leaves is
    // handled by the 'leave' message, which ends the walk with 'left'.
    if (!target) return this.finish('gone');
    this.lastTarget = { x: target.x, y: target.y };
    const rules = this.rules(me, target, f.office);
    if (rules.isGoal(me.x, me.y)) return this.finish(rules.endReason);

    // Progress: no real movement for STUCK_MS → plan again once, then give up.
    if (!this.mark || dist(me, this.mark) >= STUCK_MOVE) {
      this.mark = { x: me.x, y: me.y };
      this.markAt = now;
      this.stuckReplans = 0;
    } else if (now - this.markAt >= STUCK_MS) {
      if (this.stuckReplans > 0) return this.finish('stuck');
      this.stuckReplans = 1;
      this.markAt = now;
      this.forcePlan = true;
    }

    const targetChanged =
      this.plannedTarget !== null &&
      (dist(target, this.plannedTarget) > REPLAN_MOVE || rules.targetContext !== this.plannedContext);
    if (this.forcePlan || !this.route.length || (targetChanged && now - this.lastPlanAt >= REPLAN_MS)) {
      const raw = findPath(me, rules);
      if (!raw) return this.finish('noPath');
      this.route = smoothPath(raw, rules);
      this.idx = 1;
      this.plannedTarget = { x: target.x, y: target.y };
      this.plannedContext = rules.targetContext;
      this.lastPlanAt = now;
      this.forcePlan = false;
      this.plans++;
    }

    while (this.idx < this.route.length - 1 && dist(me, this.route[this.idx]) < REACHED) this.idx++;
    const wp = this.route[Math.min(this.idx, this.route.length - 1)];
    const d = dist(me, wp);
    if (d < REACHED) {
      // On the last waypoint without being at a goal: plan again; the stuck check ends it if that never helps.
      this.forcePlan = true;
      return { dir: { x: 0, y: 0 }, maxDist: 0 };
    }
    this.movedAny = true;
    return { dir: { x: (wp.x - me.x) / d, y: (wp.y - me.y) / d }, maxDist: d };
  }

  /**
   * The step guard (Principle III): may the body go from `me` to `next` under this frame's office? The tile under
   * the centre after the move must be open, my own, or the target's after a Go in given for it. A refusal means the step is not
   * taken and the walk plans again at once; a second refusal in a row ends the walk `stuck`.
   */
  allows(me: Point, next: Point, office?: WalkOffice | null): boolean {
    if (!this.id || !this.lastTarget) return true;
    if (this.rules(me, this.lastTarget, office).allows(me, next)) {
      this.refusals = 0;
      return true;
    }
    this.refusals++;
    this.forcePlan = true;
    if (this.refusals >= 2) this.pendingEnd = 'stuck';
    return false;
  }
}
