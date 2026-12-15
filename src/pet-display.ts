// How a pet is shown, from where it is. `petPose` (shared) says where every pet is and what it does, the same for
// everyone; this only smooths the picture: the legs move only while it walks, it keeps facing the way it last walked
// while it sits, and when its place jumps (no path to follow yet) it trots over instead of appearing there. Pure, with
// no canvas code, so it can be tested in node.
import type { PetKind, PetPose, PetPoseName } from '../shared/pets';

/** A change of place this big in one frame is a jump: the shown pet glides there. Tiles. */
const JUMP = 1;
/** How fast it glides, tiles per second: a little faster than anyone runs. */
export const EASE_SPEED = 6;
/** Further than this it just appears there: a pet gliding across the office would pass through walls for seconds. */
export const SNAP_TILES = 8;
const STEP_MS = 180;

/** World size of a pet's picture in first person. */
const PET_SIZE = 0.62;
const KIND_SCALE: Record<PetKind, number> = { cat: 1, dog: 1.15, rabbit: 0.85, bird: 0.85 };
export const petSize = (kind: PetKind) => PET_SIZE * KIND_SCALE[kind];
/** World size of a plant's picture in first person. */
export const PLANT_SIZE = 0.5;

export class PetDisplay {
  /** The shown place. */
  x = 0;
  y = 0;
  /** The way it faces: the angle it last walked at. */
  a = 0;
  /** The shown pose: the pet's own, or walking while it glides. */
  pose: PetPoseName = 'sit';
  /** Walk frame, 0 or 1; always 0 while it is not walking. */
  step = 0;
  private last: { x: number; y: number; at: number } | null = null;
  private gliding = false;

  /** Moves the shown pet on to `pose` at `clock` (milliseconds); returns itself. */
  update(pose: PetPose, clock: number): this {
    const last = this.last;
    if (!last) {
      this.last = { x: pose.x, y: pose.y, at: clock };
      this.a = pose.a;
    } else {
      if (Math.hypot(pose.x - last.x, pose.y - last.y) > JUMP) this.gliding = true;
      const reach = (EASE_SPEED * Math.max(0, clock - last.at)) / 1000;
      last.x = pose.x;
      last.y = pose.y;
      last.at = clock;
      if (this.gliding) {
        const dx = pose.x - this.x, dy = pose.y - this.y;
        const d = Math.hypot(dx, dy);
        if (d <= reach || d > SNAP_TILES) this.gliding = false;
        else {
          this.x += (dx / d) * reach;
          this.y += (dy / d) * reach;
          this.a = Math.atan2(dy, dx);
        }
      }
    }
    if (!this.gliding) {
      this.x = pose.x;
      this.y = pose.y;
      if (pose.pose === 'walk') this.a = pose.a;
    }
    this.pose = this.gliding ? 'walk' : pose.pose;
    this.step = this.pose === 'walk' ? Math.floor(clock / STEP_MS) % 2 : 0;
    return this;
  }
}
