// The big office: a ready-made 72x48 floor plan that also works as the match map. The walls are the same after half a turn about the
// middle, so neither side of a match has the better half. Blue starts in the library (top left), orange in the games corner (bottom
// right). Between them run a walk along the top, one along the bottom and the plaza round the meeting room in the middle, joined by
// the two desk studios and the lounges. Every private room hangs off a walk with one doorway, so no route leads through one.
import { currentCatalog, type Catalog } from './catalog';
import { UNPAINTED, paintChar } from './finishes';
import { NO_WALL, normalizeLayout, type Face, type Layout, type PlacedObject, type Pod, type Rect, type Room, type Rot } from './layout';

export const BIG_OFFICE_SIZE = { w: 72, h: 48 } as const;
const { w: W, h: H } = BIG_OFFICE_SIZE;

const PAINT = {
  walk: 'planks-wide:e0c9a0', plaza: 'terrazzo', plazaEdge: 'tile-large:b9b4a8', hub: 'carpet-striped:44577f', hubEdge: 'herringbone-oak',
  library: 'library-diamond', walnut: 'planks-wide:7b5436', grass: 'grass', path: 'flagstone:b9b4a8', kitchen: 'checker-tile:9ccdb4', cream: 'tile-square:e9dfc8',
  loft: 'concrete-polished', loftRug: 'carpet-loop:44577f', studio: 'planks-narrow:ecd98a', studioRug: 'carpet-loop:8aa684',
  lounge: 'carpet-loop:c8774a', coffee: 'hex-tile:e9dfc8', focus: 'felt-floor:5b6573', pointing: 'carpet-loop:6fa3c8', quiet: 'carpet-loop:7d5a86',
  workshop: 'carpet-loop:3f8f8c', birch: 'chevron-walnut:c89a62', lobby: 'marble-tile', lobbyEdge: 'parquet-square', arcade: 'checker-tile:7d5a86', arcadeEdge: 'checker-tile:464a52',
  glass: 'glass-block', leaves: 'wall-botanical:8aa684', teal: 'paint-wainscot:3f8f8c', terracotta: 'paint-wainscot:c8774a',
} as const;
type PaintName = keyof typeof PAINT;

const RM = 'item:rm-';

/** Collects the pieces of the office; every rectangle is inclusive, as in the layout format. */
class Plan {
  private walls: string[] = Array(W * H).fill(NO_WALL);
  private floor: string[] = Array(W * H).fill('.');
  private floorPaint: string[] = Array(W * H).fill(UNPAINTED);
  private wallPaint: string[] = Array(W * H).fill(UNPAINTED);
  private paints: string[] = [];
  private objects: PlacedObject[] = [];
  readonly rooms: Room[] = [];
  readonly pods: Pod[] = [];

  private each([x0, y0, x1, y1]: Rect, fn: (i: number, x: number, y: number) => void) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(y * W + x, x, y);
  }
  private slot(name: PaintName): string {
    const i = this.paints.indexOf(PAINT[name]);
    return paintChar(i >= 0 ? i : this.paints.push(PAINT[name]) - 1);
  }
  wall(r: Rect, code = '#', paint?: PaintName) {
    this.each(r, (i) => {
      this.walls[i] = code;
      this.wallPaint[i] = paint ? this.slot(paint) : UNPAINTED;
    });
  }
  /** A wall and the same one half a turn round the middle. */
  walls2(r: Rect, code = '#') {
    this.wall(r, code);
    this.wall(opposite(r), code);
  }
  open2(r: Rect) {
    this.walls2(r, NO_WALL);
  }
  /** Floor finish over a rectangle; with `edge`, the outermost ring gets that one. */
  paint(r: Rect, name: PaintName, edge?: PaintName) {
    this.each(r, (i, x, y) => {
      const rim = x === r[0] || y === r[1] || x === r[2] || y === r[3];
      this.floorPaint[i] = this.slot(edge && rim ? edge : name);
    });
  }
  put(kind: string, x: number, y: number, rot: Rot = 0) {
    this.objects.push({ id: `${kind.replace(RM, '')}-${x}-${y}`, kind, x, y, rot });
  }
  /** Ready-made items by their short name: `[name, x, y, rot]`. */
  rm(...list: [string, number, number, Rot?][]) {
    for (const [name, x, y, rot = 0] of list) this.put(RM + name, x, y, rot);
  }
  row(kind: string, x0: number, x1: number, y: number, rot: Rot = 0) {
    for (let x = x0; x <= x1; x++) this.put(kind, x, y, rot);
  }
  plants(...at: [number, number][]) {
    for (const [x, y] of at) this.put('plant', x, y);
  }
  hang(name: string, x: number, y: number, wall: Face = 's') {
    this.objects.push({ id: `${name}-${x}-${y}-${wall}`, kind: RM + name, x, y, rot: 0, wall });
  }
  /** Something small on a desk, `at` in the desk's own frame. */
  onDesk(name: string, desk: string, at: [number, number]) {
    this.objects.push({ id: `${name}-on-${desk}`, kind: RM + name, x: 0, y: 0, rot: 0, on: desk, at });
  }
  /** A table of `x0..x1` by `y0..y1` with a walkable chair at every place round it. */
  table([x0, y0, x1, y1]: Rect, ends = true) {
    this.each([x0, y0, x1, y1], (_, x, y) => this.put('table', x, y));
    this.row('chair', x0, x1, y0 - 1, 0);
    this.row('chair', x0, x1, y1 + 1, 2);
    if (ends) for (let y = y0; y <= y1; y++) {
      this.put('chair', x0 - 1, y, 3);
      this.put('chair', x1 + 1, y, 1);
    }
  }
  room(id: string, name: string, rects: Rect[], more: Partial<Room> = {}) {
    this.rooms.push({ id, name, rects, private: false, restricted: false, allowed: [], highlight: !!more.private, ...more });
  }
  /** One desk with its chair on the side it faces: 0 below, 1 left, 2 above, 3 right. (x, y) is the desk's top-left tile. */
  desk(x: number, y: number, rot: Rot, extra: string) {
    const id = `desk-${x}-${y}`;
    this.put('desk', x, y, rot);
    const [cx, cy] = ([[x + 1, y + 1], [x - 1, y + 1], [x + 1, y - 1], [x + 1, y + 1]] as const)[rot];
    this.put('chair', cx, cy, ((rot + 2) & 3) as Rot);
    this.onDesk(extra, id, [2.3, 0.3]);
  }

  layout(spawn: { x: number; y: number }, catalog: Catalog): Layout {
    const raw: Layout = {
      w: W, h: H, floor: this.floor.join(''), walls: this.walls.join(''), objects: this.objects, rooms: this.rooms, pods: this.pods, spawn,
      paints: this.paints, floorPaint: this.floorPaint.join(''), wallPaint: this.wallPaint.join(''),
    };
    return normalizeLayout(raw, catalog).layout;
  }
}

/** The rectangle half a turn round the middle of the office. */
const opposite = ([x0, y0, x1, y1]: Rect): Rect => [W - 1 - x1, H - 1 - y1, W - 1 - x0, H - 1 - y0];

function shell(p: Plan) {
  p.wall([0, 0, W - 1, 0]);
  p.wall([0, H - 1, W - 1, H - 1]);
  p.wall([0, 0, 0, H - 1]);
  p.wall([W - 1, 0, W - 1, H - 1]);
  // Windows in pairs along the outer walls.
  for (const x of [3, 8, 13, 19, 22, 48, 52, 58, 67]) p.walls2([x, 0, x + 1, 0], 'G');
  for (const x of [28, 32, 38, 42]) p.wall([x, H - 1, x + 1, H - 1], 'G');
  for (const y of [13, 17, 20, 23, 27, 30, 33]) p.walls2([0, y, 0, y + 1], 'G');

  // The rooms along the top, and the same along the bottom: wide, narrow, wide, narrow, wide.
  p.walls2([0, 10, W - 1, 10]);
  for (const x of [16, 25, 46, 55]) p.walls2([x, 0, x, 10]);
  p.open2([4, 10, 5, 10]); // library | games: two ways out to the walk and one through the neighbour
  p.open2([11, 10, 12, 10]);
  p.open2([16, 4, 16, 5]);
  p.open2([25, 2, 25, 3]); // not in line with the door before it, so nobody looks through all three rooms
  p.open2([22, 10, 23, 10]);
  p.open2([28, 10, 43, 10]); // kitchen | lobby: open fronts on the plaza
  p.open2([49, 10, 49, 10]); // focus room | quiet room
  p.open2([59, 10, 60, 10]); // pointing room | workshop

  // Short walls and tall shelves stagger the long views along the walks.
  p.walls2([20, 11, 20, 13]);
  p.walls2([51, 11, 51, 13]);
  p.walls2([20, 17, 20, 21]);
  p.walls2([20, 26, 20, 30]);
  p.walls2([26, 13, 26, 17], 'B');
  p.wall([45, 13, 45, 17], '#', 'leaves');
  p.wall([26, 30, 26, 34], '#', 'leaves');
}

function hub(p: Plan) {
  // Cut corners, so people flow round it instead of meeting a box.
  for (const r of [[30, 18, 41, 18], [29, 19, 30, 19], [41, 19, 42, 19], [28, 20, 29, 20], [42, 20, 43, 20], [28, 20, 28, 27], [43, 20, 43, 27], [28, 27, 29, 27], [42, 27, 43, 27], [29, 28, 30, 28], [41, 28, 42, 28], [30, 29, 41, 29]] as Rect[]) p.wall(r, '#', 'glass');
  p.wall([34, 18, 37, 18], 'W');
  p.wall([35, 29, 36, 29], NO_WALL);
  const rects: Rect[] = [[29, 21, 42, 26], [30, 20, 41, 20], [31, 19, 40, 19], [30, 27, 41, 27], [31, 28, 40, 28]];
  for (const r of rects) p.paint(r, 'hubEdge');
  p.paint([30, 21, 41, 26], 'hub');
  p.paint([35, 29, 36, 29], 'hubEdge');
  p.table([32, 23, 39, 24]);
  p.plants([31, 19], [40, 19], [31, 28], [40, 28]);
  p.rm(['potted-palm', 29, 21], ['potted-palm', 42, 21], ['cabinet', 29, 26], ['floor-lamp', 42, 26]);
  p.room('meeting-hub', 'The Round Table', rects, { private: true, style: { theme: 'scandinavian' } });
}

function plaza(p: Plan) {
  p.paint([1, 11, 70, 15], 'walk');
  p.paint([1, 32, 70, 36], 'walk');
  p.paint([20, 15, 51, 32], 'plaza');
  for (const r of [[28, 10, 43, 10], [28, 37, 43, 37]] as Rect[]) p.paint(r, 'plazaEdge');

  // Lounge, left of the meeting room.
  p.paint([21, 17, 25, 20], 'lounge');
  p.paint([21, 27, 25, 30], 'lounge');
  p.row('sofa', 22, 24, 17, 0);
  p.row('sofa', 22, 24, 30, 2);
  p.rm(['floor-lamp', 21, 17], ['coffee-table', 22, 19], ['armchair', 25, 19, 1], ['coffee-table', 23, 28], ['armchair', 21, 28, 3], ['floor-lamp', 25, 30], ['star-rug', 23, 23], ['bookshelf', 23, 21, 2], ['bookshelf', 23, 26]);
  p.plants([25, 17], [21, 30]);
  p.room('lounge', 'Lounge', [[21, 17, 27, 30]]);

  // Coffee corner, right of it.
  p.paint([46, 17, 50, 20], 'coffee');
  p.paint([46, 27, 50, 30], 'coffee');
  for (const y of [17, 18, 29, 30]) {
    p.put('table', 48, y);
    p.rm(['bar-stool', 47, y, 3], ['bar-stool', 49, y, 1]);
  }
  p.rm(['round-rug', 47, 23], ['statue', 47, 23], ['vase', 50, 20], ['water-cooler', 50, 27], ['display-case', 46, 20], ['fern', 46, 27], ['bookshelf', 47, 21, 2], ['bookshelf', 47, 26]);
  p.room('coffee', 'Coffee Corner', [[44, 17, 50, 30]]);

  // In front of the kitchen and of the lobby: low things to sit at, look over and duck behind.
  for (const x of [30, 41]) {
    p.put('table', x, 14);
    p.put('chair', x - 1, 14, 3);
    p.put('chair', x + 1, 14, 1);
  }
  p.rm(['bench', 35, 15], ['bench', 30, 33, 2], ['bench', 40, 33, 2], ['arrow-decals', 34, 31, 3], ['logo-mat', 35, 34]);
  p.plants([34, 15], [37, 15], [32, 33], [39, 33]);

  // Cover along both walks: planters and low shelves with room to pass on either side.
  p.rm(['low-shelf', 8, 13], ['low-shelf', 61, 13], ['bench', 54, 14], ['bench', 16, 12]);
  p.rm(['low-shelf', 62, 34, 2], ['low-shelf', 9, 34, 2], ['bench', 16, 33, 2], ['bench', 54, 35, 2]);
  p.plants([10, 13], [63, 13], [61, 34], [8, 34]);
  p.rm(['potted-palm', 1, 11], ['potted-palm', 70, 11], ['potted-palm', 1, 36], ['potted-palm', 70, 36], ['standing-sign', 19, 11], ['coat-rack', 52, 36]);
  for (const [name, x] of [['framed-picture', 8], ['clock', 18], ['poster', 47], ['framed-picture', 53], ['banner', 64]] as const) p.hang(name, x, 10);
  p.room('north-walk', 'North Walk', [[1, 11, 70, 14], [20, 15, 51, 16]]);
  p.room('south-walk', 'South Walk', [[1, 33, 70, 36], [20, 31, 51, 32]]);
}

const DESK_TOYS = ['small-plant', 'mug', 'desk-lamp', 'photo-frame', 'headphones', 'pen-cup', 'laptop', 'small-plant'];

/** Sixteen desks: two islands of six, and four along the windows. */
function studio(p: Plan, side: 'west' | 'east') {
  const west = side === 'west';
  const rug: PaintName = west ? 'loftRug' : 'studioRug';
  const place = (r: Rect): Rect => (west ? r : opposite(r));
  let n = west ? 0 : 3;
  const toy = () => DESK_TOYS[n++ % DESK_TOYS.length];
  p.paint(place([1, 16, 19, 31]), west ? 'loft' : 'studio');
  p.paint(place([20, 22, 20, 25]), 'plazaEdge');
  for (const [i, y] of [16, 26].entries()) {
    const island = place([6, y, 16, y + 5]);
    p.paint(island, rug);
    for (let k = 0; k < 3; k++) {
      p.desk(island[0] + k * 4, island[1] + 2, 2, toy());
      p.desk(island[0] + k * 4, island[1] + 3, 0, toy());
    }
    p.pods.push({ id: `${side}-island-${i + 1}`, name: `${west ? 'West' : 'East'} island ${i + 1}`, rects: [island], mode: 'ambient' });
    const windows = place([1, y, 3, y + 5]);
    p.paint(windows, rug);
    for (const dy of [0, 3]) p.desk(west ? 1 : 70, windows[1] + dy, west ? 3 : 1, toy());
    p.pods.push({ id: `${side}-window-${i + 1}`, name: `${west ? 'West' : 'East'} window ${i + 1}`, rects: [windows], mode: 'ambient' });
  }
  if (west) {
    p.rm(['round-meeting-table', 10, 23], ['stool', 9, 23, 3], ['stool', 12, 24, 1], ['bookshelf', 1, 23, 3], ['printer-stand', 19, 17, 1], ['filing-cabinet', 19, 18, 1], ['locker', 19, 29, 1], ['locker', 19, 30, 1], ['bicycle', 7, 23]);
    p.plants([19, 20], [19, 27], [14, 23]);
    p.room('west-studio', 'West Studio', [[1, 15, 19, 32]], { style: { theme: 'industrial-loft' } });
  } else {
    p.rm(['drafting-table', 60, 23], ['stool', 59, 23, 3], ['drafting-table', 60, 24, 2], ['stool', 62, 24, 1], ['aquarium', 70, 23, 1], ['storage-cube', 52, 17, 3], ['storage-cube', 52, 18, 3], ['wardrobe', 52, 29, 3], ['printer-stand', 52, 30, 3], ['globe', 57, 24]);
    p.rm(['fern', 52, 20], ['fern', 52, 27], ['fern', 64, 23]);
    p.room('east-studio', 'East Studio', [[52, 15, 70, 32]], { style: { theme: 'scandinavian' } });
  }
}

function topRooms(p: Plan) {
  // Library: blue's corner, open floor at the top left, shelves between it and the doors.
  p.paint([1, 1, 15, 9], 'library', 'walnut');
  p.rm(['bookshelf', 6, 1], ['bookshelf', 8, 1], ['bookshelf', 10, 1], ['bookshelf', 12, 1], ['globe', 15, 1], ['bookshelf', 7, 4], ['bookshelf', 9, 4], ['bookshelf', 7, 7, 2], ['low-shelf', 3, 5], ['armchair', 1, 7, 3], ['floor-lamp', 1, 8], ['coffee-table', 2, 7], ['floor-lamp', 15, 9]);
  p.table([13, 7, 14, 7], false);
  p.plants([1, 4], [15, 2]);
  p.hang('framed-picture', 10, 0);
  p.room('library', 'Library', [[1, 1, 15, 9]], { style: { theme: 'cozy-cabin' } });

  // Garden: a green way round between the library and the kitchen.
  p.paint([17, 1, 24, 9], 'grass');
  for (const r of [[16, 4, 19, 5], [18, 3, 23, 3], [22, 2, 25, 3], [22, 4, 23, 10], [18, 6, 21, 6]] as Rect[]) p.paint(r, 'path');
  p.rm(['potted-palm', 17, 1], ['potted-palm', 24, 1], ['bench', 20, 1], ['fern', 19, 1], ['fern', 22, 1], ['fern', 24, 4], ['cactus', 17, 7], ['aquarium', 18, 9, 2], ['potted-palm', 20, 8], ['fern', 24, 9], ['vase', 20, 4], ['fern', 21, 4], ['fern', 20, 5], ['vase', 21, 5]);
  p.room('garden', 'Garden', [[17, 1, 24, 9]], { style: { theme: 'garden-atrium' } });

  // Kitchen: counters along the back, three tables, and a bar on the plaza.
  p.wall([27, 0, 33, 0], 'K');
  p.wall([38, 0, 44, 0], 'K');
  p.wall([34, 0, 37, 0], 'G');
  p.paint([26, 1, 45, 9], 'kitchen', 'cream');
  for (const x of [29, 35, 41]) p.table([x, 4, x + 1, 4], false);
  p.rm(['water-cooler', 26, 1], ['cabinet', 26, 9, 2], ['reception-desk', 33, 10], ['reception-desk', 36, 10], ['waste-bin', 45, 2], ['coffee-table', 34, 8]);
  for (const x of [33, 35, 36, 38]) p.rm(['bar-stool', x, 11, 2]);
  p.plants([45, 1], [45, 9], [32, 7], [39, 7]);
  p.room('kitchen', 'Kitchen', [[26, 1, 45, 9]], { jam: true });

  // Focus room: four people and a board.
  p.wall([50, 0, 51, 0], 'W');
  p.paint([47, 1, 54, 9], 'focus');
  p.rm(['round-meeting-table', 50, 4], ['floor-lamp', 47, 1], ['cabinet', 53, 9, 2], ['armchair', 54, 6, 1], ['rectangle-rug', 48, 8]);
  p.put('chair', 50, 3, 0);
  p.put('chair', 51, 6, 2);
  p.put('chair', 49, 5, 3);
  p.put('chair', 52, 4, 1);
  p.plants([54, 1], [47, 9]);
  p.paint([49, 10, 49, 10], 'focus');
  p.room('focus', 'Focus Room', [[47, 1, 54, 9]], { private: true, style: { theme: 'night-mode' } });

  // Pointing room.
  p.wall([61, 0, 65, 0], 'W');
  p.paint([56, 1, 70, 9], 'pointing', 'birch');
  p.table([60, 4, 66, 5]);
  p.rm(['cabinet', 56, 1], ['water-cooler', 70, 1], ['standing-sign', 57, 9, 2], ['low-shelf', 64, 9, 2], ['potted-palm', 70, 9], ['armchair', 69, 4, 1], ['armchair', 69, 6, 1]);
  p.plants([56, 9], [68, 9]);
  p.hang('corkboard', 64, 10, 'n');
  p.hang('clock', 69, 0);
  p.paint([59, 10, 60, 10], 'birch');
  p.room('pointing', 'Pointing Room', [[56, 1, 70, 9]], { private: true, pointing: true, style: { theme: 'scandinavian' } });
}

function bottomRooms(p: Plan) {
  // Workshop: the big private room for a whole team.
  p.wall([4, 37, 8, 37], 'W');
  p.paint([1, 38, 15, 46], 'workshop', 'birch');
  p.table([4, 41, 9, 42]);
  p.rm(['workbench', 13, 46, 2], ['cardboard-boxes', 15, 46], ['toolbox', 15, 45], ['potted-palm', 1, 38], ['filing-cabinet', 1, 46], ['locker', 15, 38], ['armchair', 13, 42, 1], ['coffee-table', 5, 45], ['bean-bag', 4, 45, 3], ['bean-bag', 7, 45, 1], ['bean-bag', 9, 45, 1]);
  p.plants([2, 46], [14, 38]);
  p.hang('small-whiteboard', 14, 37);
  p.paint([11, 37, 12, 37], 'birch');
  p.room('workshop', 'Workshop', [[1, 38, 15, 46]], { private: true, style: { theme: 'garden-atrium' } });

  // Quiet room.
  p.paint([17, 38, 24, 46], 'quiet');
  p.rm(['bookshelf', 17, 38], ['floor-lamp', 24, 38], ['armchair', 18, 41, 3], ['coffee-table', 19, 41], ['armchair', 21, 41, 1], ['round-rug', 19, 43], ['armchair', 18, 45, 3], ['floor-lamp', 17, 46], ['vase', 24, 46]);
  p.plants([17, 43], [24, 42]);
  p.row('sofa', 20, 22, 46, 2);
  p.hang('framed-picture', 20, 37);
  p.paint([22, 37, 22, 37], 'quiet');
  p.room('quiet', 'Quiet Room', [[17, 38, 24, 46]], { private: true, style: { theme: 'night-mode' } });

  // Lobby: where everyone arrives, looking up the middle at the meeting room.
  p.paint([26, 38, 45, 46], 'lobby', 'lobbyEdge');
  p.rm(['reception-desk', 34, 45], ['welcome-mat', 35, 42], ['runner-carpet', 34, 39], ['standing-sign', 32, 45], ['potted-palm', 38, 45], ['umbrella-stand', 26, 38], ['coat-rack', 26, 39], ['coffee-table', 28, 43], ['coffee-table', 41, 43], ['armchair', 31, 43, 1], ['armchair', 44, 43, 1], ['floor-lamp', 26, 46], ['floor-lamp', 45, 46], ['display-case', 45, 38]);
  p.row('sofa', 28, 30, 45, 2);
  p.row('sofa', 41, 43, 45, 2);
  p.rm(['potted-palm', 32, 37], ['potted-palm', 39, 37]);
  p.plants([26, 43], [45, 42]);
  p.room('lobby', 'Lobby', [[26, 38, 45, 46]]);

  // Den: a warm way round between the lobby and the games corner.
  p.paint([47, 38, 54, 46], 'lounge', 'walnut');
  p.rm(['bookshelf', 52, 38], ['guitar-stand', 54, 38], ['floor-lamp', 47, 46], ['armchair', 48, 43, 3], ['coffee-table', 50, 43], ['armchair', 53, 45, 1], ['fern', 47, 42], ['star-rug', 50, 40], ['cabinet', 53, 46, 2]);
  p.row('sofa', 49, 51, 45, 2);
  p.plants([54, 41], [52, 46]);
  p.hang('poster', 51, 37);
  p.room('den', 'Den', [[47, 38, 54, 46]], { style: { theme: 'cozy-cabin' } });

  // Games corner: orange's corner, open floor at the bottom right.
  p.paint([56, 38, 70, 46], 'arcade', 'arcadeEdge');
  for (const x of [56, 57, 62, 63, 64]) p.rm(['arcade-cabinet', x, 38]);
  p.rm(['stool', 62, 39, 2], ['stool', 64, 39, 2], ['low-shelf', 67, 42, 2], ['low-shelf', 58, 46, 2], ['bean-bag', 57, 44, 3], ['coffee-table', 58, 44], ['bean-bag', 60, 44, 1], ['gaming-chair', 70, 39, 1], ['robot-toy', 69, 38], ['skateboard', 64, 46], ['locker', 56, 46]);
  for (const x of [61, 62, 63]) p.put('table', x, 42);
  for (const x of [61, 63]) {
    p.rm(['stool', x, 41], ['stool', x, 43, 2]);
  }
  p.plants([70, 41], [56, 40], [65, 46]);
  p.hang('banner', 58, 37);
  p.hang('poster', 69, 37);
  p.room('games', 'Games Corner', [[56, 38, 70, 46]], { style: { theme: 'retro-arcade' } });
}

/** The big office as a layout, the same every time. The catalog must hold the ready-made items (it does unless a test passes its own). */
export function bigOfficeLayout(catalog: Catalog = currentCatalog()): Layout {
  const p = new Plan();
  shell(p);
  plaza(p);
  hub(p);
  studio(p, 'west');
  studio(p, 'east');
  topRooms(p);
  bottomRooms(p);
  return p.layout({ x: 35, y: 42 }, catalog);
}
