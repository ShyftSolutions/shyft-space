import { describe, expect, it } from 'vitest';
import {
  addCanvasPieces, afterPhaseEnd, failsRun, findingKey, hudPieces, gapBetween, groupFindings, inRects, intersect, isIntended, judge, offscreen, overlapShare, pairsOf, parseKnown, splitKnown, walkableTilesNear,
  type MeasuredState,
} from '../../tools/e2e/ui-rules.mjs';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const state = (over: Partial<MeasuredState>): MeasuredState => ({ viewport: { w: 1000, h: 600 }, pieces: [], controls: [], ...over });

describe('boxes', () => {
  it('finds the overlap of two boxes, or none', () => {
    expect(intersect(box(0, 0, 100, 100), box(50, 50, 100, 100))).toEqual(box(50, 50, 50, 50));
    expect(intersect(box(0, 0, 10, 10), box(10, 0, 10, 10))).toBeNull();
  });
  it('measures the overlap against the smaller box', () => {
    expect(overlapShare(box(0, 0, 100, 100), box(90, 0, 100, 10))).toBeCloseTo(0.1);
    expect(overlapShare(box(0, 0, 10, 10), box(20, 20, 10, 10))).toBe(0);
  });
  it('measures the empty gap, also diagonally', () => {
    expect(gapBetween(box(0, 0, 10, 10), box(15, 0, 10, 10))).toBe(5);
    expect(gapBetween(box(0, 0, 10, 10), box(13, 14, 10, 10))).toBe(5);
    expect(gapBetween(box(0, 0, 10, 10), box(5, 5, 10, 10))).toBe(0);
  });
  it('says how much of a box is off the page, and whether its middle is', () => {
    expect(offscreen(box(0, 0, 50, 50), 100, 100)).toEqual({ share: 0, centre: false });
    expect(offscreen(box(75, 0, 50, 50), 100, 100)).toEqual({ share: 0.5, centre: false });
    expect(offscreen(box(110, 0, 50, 50), 100, 100)).toEqual({ share: 1, centre: true });
  });
});

describe('judge: pieces', () => {
  const a = { id: '#a', box: box(0, 0, 100, 100) };
  it('is quiet for pieces that are well apart', () => {
    expect(judge(state({ pieces: [a, { id: '#b', box: box(200, 0, 100, 100) }] }))).toEqual([]);
  });
  it('reports a big overlap as MAJOR and says which piece is on top', () => {
    const f = judge(state({ pieces: [a, { id: '#b', box: box(50, 0, 100, 100) }], pairTop: { '#a|#b': '#b' } }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'MAJOR', rule: 'overlap', a: '#b', b: '#a' });
  });
  it('reports a small overlap as MINOR', () => {
    const f = judge(state({ pieces: [a, { id: '#b', box: box(95, 0, 100, 100) }] }));
    expect(f.map((x) => x.level)).toEqual(['MINOR']);
  });
  it('reports pieces closer than 8 px as MINOR and 8 px or more as fine', () => {
    expect(judge(state({ pieces: [a, { id: '#b', box: box(105, 0, 100, 100) }] })).map((x) => x.rule)).toEqual(['close']);
    expect(judge(state({ pieces: [a, { id: '#b', box: box(108, 0, 100, 100) }] }))).toEqual([]);
  });
  it('does not call a gap of 7.99 px close (rounding), but 7 px and 4 px are', () => {
    expect(judge(state({ pieces: [a, { id: '#b', box: box(107.99, 0, 100, 100) }] }))).toEqual([]);
    expect(judge(state({ pieces: [a, { id: '#b', box: box(107.5, 0, 100, 100) }] }))).toEqual([]);
    expect(judge(state({ pieces: [a, { id: '#b', box: box(107, 0, 100, 100) }] })).map((x) => x.rule)).toEqual(['close']);
    expect(judge(state({ pieces: [a, { id: '#b', box: box(104, 0, 100, 100) }] })).map((x) => x.rule)).toEqual(['close']);
  });
  it('does not call a piece flush with the page edge sticking out, whatever the fractions', () => {
    expect(judge(state({ pieces: [{ id: '#a', box: box(33.3, 10.1, 966.7, 100.3) }] }))).toEqual([]);
    expect(judge(state({ pieces: [{ id: '#a', box: box(960.4, 0, 40, 100) }] }))).toEqual([]);
    expect(judge(state({ pieces: [{ id: '#a', box: box(-0.4, -0.3, 100, 100) }] }))).toEqual([]);
  });
  it('reports a piece 1 px over the page edge as MINOR and one 30% off as MAJOR', () => {
    const one = judge(state({ pieces: [{ id: '#a', box: box(961, 0, 40, 100) }] }));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ level: 'MINOR', rule: 'offscreen-piece' });
    const big = judge(state({ pieces: [{ id: '#a', box: box(930, 0, 100, 100) }] }));
    expect(big[0]).toMatchObject({ level: 'MAJOR', rule: 'offscreen-piece' });
  });
  it('lets a listed intended overlap through, in either order', () => {
    const s = state({ pieces: [a, { id: '#b', box: box(50, 0, 100, 100) }] });
    expect(judge(s, [['#b', '#a', 'the card sits on the panel on purpose']])).toEqual([]);
    expect(isIntended([['#b', '#a', 'why']], '#a', '#b')).toBe(true);
  });
  it('reports a piece that sticks out of the page', () => {
    const f = judge(state({ pieces: [{ id: '#a', box: box(950, 0, 100, 100) }] }));
    expect(f[0]).toMatchObject({ level: 'MAJOR', rule: 'offscreen-piece' });
  });
});

describe('judge: intended pairs that apply only when flagged', () => {
  const FLAG = 'body[data-centre-over]';
  const intended: [string, string, string, { when: string }][] = [['#q', '#p', 'the card sits over the panel on purpose', { when: FLAG }]];
  const piece = { id: '#p', box: box(100, 100, 200, 100) };
  const over = { id: '#q', box: box(150, 100, 200, 100) };
  const ctl = (extra: object) => ({ id: '#p > Go', piece: '#p', box: box(120, 120, 60, 30), ...extra });
  const covered = (extra: object, ...rest: [string[]?]) => judge(state({ pieces: [piece, over], pairTop: { '#p|#q': '#q' }, controls: [ctl(extra)] }), intended, ...rest);

  it('gives no overlap finding for an intended pair once its flag matched, and a finding without it', () => {
    const s = state({ pieces: [piece, over], pairTop: { '#p|#q': '#q' } });
    expect(judge(s, intended, [FLAG])).toEqual([]);
    expect(judge(s, intended, [])).toMatchObject([{ rule: 'overlap' }]);
    expect(judge(s, intended)).toMatchObject([{ rule: 'overlap' }]);
    expect(judge(s, intended, ['body[data-other]'])).toMatchObject([{ rule: 'overlap' }]);
  });
  it('gives no covered-center or covered-part finding for an intended pair once flagged', () => {
    expect(covered({ centreCovered: true, coveredBy: '#q' }, [FLAG]).filter((f) => f.rule.startsWith('covered'))).toEqual([]);
    expect(covered({ partCovered: true, coveredBy: '#q' }, [FLAG]).filter((f) => f.rule.startsWith('covered'))).toEqual([]);
  });
  it('is a BLOCKER (or MAJOR) as today without the flag', () => {
    expect(covered({ centreCovered: true, coveredBy: '#q' }).find((f) => f.rule === 'covered-center')).toMatchObject({ level: 'BLOCKER', a: '#q', b: '#p' });
    expect(covered({ partCovered: true, coveredBy: '#q' }).find((f) => f.rule === 'covered-part')).toMatchObject({ level: 'MAJOR' });
  });
  it('still reports a control covered by a piece that is not intended', () => {
    const f = judge(state({ pieces: [piece, over, { id: '#z', box: box(110, 100, 100, 100) }], controls: [ctl({ centreCovered: true, coveredBy: '#z' })] }), intended, [FLAG]);
    expect(f.find((x) => x.rule === 'covered-center')).toMatchObject({ level: 'BLOCKER', a: '#z', b: '#p' });
  });
  it('lets an entry without a `when` apply to controls too, as before', () => {
    const f = judge(state({ pieces: [piece, over], controls: [ctl({ centreCovered: true, coveredBy: '#q' })] }), [['#q', '#p', 'on purpose']]);
    expect(f.filter((x) => x.rule === 'covered-center')).toEqual([]);
  });
  it('isIntended honours the flag', () => {
    expect(isIntended(intended, '#p', '#q', [FLAG])).toBe(true);
    expect(isIntended(intended, '#p', '#q', new Set([FLAG]))).toBe(true);
    expect(isIntended(intended, '#p', '#q')).toBe(false);
  });
});

describe('judge: full-screen screens', () => {
  const screen = { id: '#studio', box: box(0, 0, 1000, 600), fullScreen: true };
  it('reports a piece drawn over a full-screen screen as MAJOR', () => {
    const f = judge(state({ pieces: [screen, { id: '.notice#1', box: box(10, 10, 100, 30) }], pairTop: { '#studio|.notice#1': '.notice#1' } }));
    expect(f).toMatchObject([{ level: 'MAJOR', rule: 'over-fullscreen', a: '.notice#1', b: '#studio' }]);
  });
  it('ignores pieces that lie under the screen', () => {
    const f = judge(state({ pieces: [screen, { id: '#hud', box: box(10, 10, 100, 30), beneath: true }], controls: [{ id: 'x', piece: '#hud', box: box(10, 10, 20, 20), centreCovered: true, coveredBy: '#studio' }] }));
    expect(f).toEqual([]);
  });
});

describe('judge: controls', () => {
  const piece = { id: '#p', box: box(100, 100, 200, 100) };
  const ctl = (extra: object) => ({ id: '#p > Go', piece: '#p', box: box(120, 120, 60, 30), ...extra });
  it('is a BLOCKER when the middle of a control is covered', () => {
    const f = judge(state({ pieces: [piece], controls: [ctl({ centreCovered: true, coveredBy: '#q' })] }));
    expect(f[0]).toMatchObject({ level: 'BLOCKER', rule: 'covered-center', a: '#q', b: '#p' });
  });
  it('is a MAJOR when only part of a control is covered', () => {
    expect(judge(state({ pieces: [piece], controls: [ctl({ partCovered: true, coveredBy: '#q' })] }))[0]).toMatchObject({ level: 'MAJOR', rule: 'covered-part' });
  });
  it('is a BLOCKER when a control is off the page and a MAJOR when partly off', () => {
    expect(judge(state({ pieces: [piece], controls: [ctl({ box: box(1100, 100, 60, 30) })] })).some((x) => x.level === 'BLOCKER' && x.rule === 'offscreen-center')).toBe(true);
    expect(judge(state({ pieces: [piece], controls: [ctl({ box: box(960, 100, 60, 30) })] })).some((x) => x.level === 'MAJOR' && x.rule === 'offscreen-part')).toBe(true);
  });
  it('reports one finding for many controls covered by the same piece', () => {
    const f = judge(state({ pieces: [piece], controls: [ctl({ centreCovered: true, coveredBy: '#q' }), ctl({ id: '#p > Stop', centreCovered: true, coveredBy: '#q' }), ctl({ id: '#p > Pause', partCovered: true, coveredBy: '#q' })] }));
    expect(f.filter((x) => x.rule === 'covered-center')).toHaveLength(1);
    expect(f[0].text).toContain('2 controls');
    expect(f.filter((x) => x.rule === 'covered-part')).toHaveLength(1);
  });
  it('does not call something inside the same piece a clash between pieces', () => {
    expect(judge(state({ pieces: [piece], controls: [ctl({ centreCovered: true, coveredBy: '#p' })] }))).toEqual([]);
  });
  it('notes small click targets', () => {
    expect(judge(state({ pieces: [piece], controls: [ctl({ box: box(120, 120, 16, 16) })] })).map((x) => x.rule)).toEqual(['small-target']);
  });
  it('reports page errors as BLOCKER, cut text and unknown fixed elements as NOTE', () => {
    const f = judge(state({ errors: ['TypeError: x is not a function'], cut: [{ id: '#p span' }], unknownFixed: ['div.toast'] }));
    expect(f.map((x) => [x.level, x.rule])).toEqual([['NOTE', 'cut-text'], ['NOTE', 'unknown-fixed'], ['BLOCKER', 'page-error']]);
  });
});

describe('the known list', () => {
  const f = (over: object) => ({ level: 'MAJOR' as const, rule: 'overlap', a: '#a', b: '#b', text: 't', window: '1280x720', state: 's1', ...over });
  it('keys a finding by rule, window and the two pieces, in either order', () => {
    expect(findingKey({ rule: 'overlap', a: '#b', b: '#a' }, '1280x720')).toBe(findingKey({ rule: 'overlap', a: '#a', b: '#b' }, '1280x720'));
    expect(findingKey({ rule: 'overlap', a: '#a', b: '#b' }, '1280x720')).not.toBe(findingKey({ rule: 'overlap', a: '#a', b: '#b' }, '1024x768'));
  });
  it('groups the same finding from several states and keeps the worst level', () => {
    const g = groupFindings([f({}), f({ state: 's2', level: 'MINOR' }), f({ state: 's3', a: '#c' })]);
    expect(g).toHaveLength(2);
    expect(g.find((x) => x.a === '#a')?.states).toEqual(['s1', 's2']);
  });
  it('reports only findings that are not in the known list', () => {
    const groups = groupFindings([f({}), f({ a: '#c' })]);
    const known = parseKnown(JSON.stringify([groups[0].key]));
    const { fresh, known: old } = splitKnown(groups, known);
    expect(fresh).toHaveLength(1);
    expect(old).toHaveLength(1);
    expect(failsRun(splitKnown(groups, parseKnown(JSON.stringify(groups.map((g) => g.key)))).fresh)).toBe(false);
    expect(failsRun(fresh)).toBe(true);
  });
  it('reads a list or an object with keys, and refuses anything else', () => {
    expect([...parseKnown('["a","b"]').keys()]).toEqual(['a', 'b']);
    expect([...parseKnown('{"keys":["a"]}').keys()]).toEqual(['a']);
    expect(() => parseKnown('{"x":1}')).toThrow();
  });
  it('reads keys with their level, next to plain keys', () => {
    const known = parseKnown('[{"key":"a","level":"MINOR"},"b"]');
    expect(known.get('a')).toBe('MINOR');
    expect(known.get('b')).toBeNull();
    expect(() => parseKnown('[{"key":"a","level":"HUGE"}]')).toThrow();
    expect(() => parseKnown('[{"level":"MINOR"}]')).toThrow();
  });
  it('a known MINOR that is now MAJOR is new; the same or a lower level stays known', () => {
    const groups = groupFindings([f({ level: 'MAJOR' })]);
    const key = groups[0].key;
    expect(splitKnown(groups, parseKnown(JSON.stringify([{ key, level: 'MINOR' }]))).fresh).toHaveLength(1);
    expect(splitKnown(groups, parseKnown(JSON.stringify([{ key, level: 'MAJOR' }]))).fresh).toHaveLength(0);
    expect(splitKnown(groups, parseKnown(JSON.stringify([{ key, level: 'BLOCKER' }]))).fresh).toHaveLength(0);
    expect(splitKnown(groups, parseKnown(JSON.stringify([key]))).fresh).toHaveLength(0); // a plain key: any level
  });
});

describe('pairsOf', () => {
  it('lists each unordered pair once', () => {
    expect(pairsOf(['a', 'b', 'c'])).toEqual([['a', 'b'], ['a', 'c'], ['b', 'c']]);
    expect(pairsOf(['a'])).toEqual([]);
  });
});

describe('afterPhaseEnd', () => {
  it('starts over when an entry measured something, and gives up after three in a row that did not', () => {
    expect(afterPhaseEnd(2, 4)).toEqual({ strikes: 0, giveUp: false });
    expect(afterPhaseEnd(0, 0)).toEqual({ strikes: 1, giveUp: false });
    expect(afterPhaseEnd(1, 0)).toEqual({ strikes: 2, giveUp: false });
    expect(afterPhaseEnd(2, 0)).toEqual({ strikes: 3, giveUp: true });
  });
});

describe('hud pieces (zones are not pieces)', () => {
  type N = { id: string; tagName: string; className?: string; dataset?: Record<string, string>; children: N[]; flash?: boolean };
  const el = (id: string, children: N[] = [], extra: Partial<N> = {}): N => ({ id, tagName: 'DIV', className: '', dataset: {}, children, ...extra });
  const zone = (name: string, children: N[]): N => el('', children, { dataset: { hudZone: name } });
  const ids = (kids: N[]) => hudPieces(kids, (k: N) => !!k.flash).map(([, id]) => id);

  it('lists a flat overlay with the ids the elements have', () => {
    const kids = [
      el('placeChip'),
      el('viewToggle'),
      el('minimap'),
      el('notices', [el(''), el('')]),
      el('arenaHud', [el('ahCross'), el('', [], { className: 'ahTop big' }), el('flash', [], { flash: true })]),
      el('', [], { tagName: 'SECTION' }),
    ];
    expect(ids(kids)).toEqual(['#placeChip', '#viewToggle', '#minimap', 'notice#1', 'notice#2', '#arenaHud>#ahCross', '#arenaHud>.ahTop', 'section']);
  });

  it('looks inside zones, nested ones too, and keeps the same ids', () => {
    const kids = [
      zone('top-left', [el('placeChip'), el('people')]),
      zone('top-right', [el('viewToggle'), el('minimap'), zone('side', [el('statusPanel')])]),
      zone('bar', [el('bar')]),
      zone('bottom', [zone('bottom-right', [el('notices', [el('')]), el('keysCard')])]),
      el('arenaHud', [el('ahCross')]),
    ];
    expect(ids(kids)).toEqual(['#placeChip', '#people', '#viewToggle', '#minimap', '#statusPanel', '#bar', 'notice#1', '#keysCard', '#arenaHud>#ahCross']);
  });

  it('measures the hint line\'s hints, not the line (it is a wrapper like a zone)', () => {
    const kids = [zone('bottom', [zone('bottom-centre', [el('hintLine', [el('deskHint'), el('deskCue'), el('lockHint')])])])];
    expect(ids(kids)).toEqual(['#deskHint', '#deskCue', '#lockHint']);
  });

  it('leaves out the screen-reader-only live line', () => {
    const kids = [zone('top-left', [el('placeChip'), el('placeLive', [], { className: 'sr' }), el('people')])];
    expect(ids(kids)).toEqual(['#placeChip', '#people']);
  });
});

describe('hud pieces without an id inside a zone', () => {
  type N = { id: string; tagName: string; className?: string; dataset?: Record<string, string>; children: N[] };
  const el = (id: string, children: N[] = [], extra: Partial<N> = {}): N => ({ id, tagName: 'DIV', className: '', dataset: {}, children, ...extra });
  it('names it by its first class, not its tag', () => {
    const zone = el('', [el('', [], { className: 'ahBottom wide' }), el('people')], { dataset: { hudZone: 'bottom' } });
    expect(hudPieces([zone, el('', [], { tagName: 'SECTION' })], () => false).map(([, id]) => id)).toEqual(['.ahBottom', '#people', 'section']);
  });
});

describe('room targets', () => {
  // a 6x4 world; the room is x 1..5, y 1..3; a table blocks the middle tiles (3,1) and (3,2)
  const world = { w: 6, h: 4, block: new Uint8Array(24) };
  world.block[1 * 6 + 3] = 1; world.block[2 * 6 + 3] = 1;
  it('skips blocked tiles and returns the nearest free one first', () => {
    const t = walkableTilesNear(world, [[1, 1, 5, 3]], { x: 3.5, y: 1.5 });
    expect(t[0]).toEqual({ x: 2.5, y: 1.5 });
    expect(t.some((p) => p.x === 3.5 && (p.y === 1.5 || p.y === 2.5))).toBe(false);
    expect(t).toHaveLength(6);
  });
  it('stays inside the room and the world, and is empty when nothing is free', () => {
    expect(walkableTilesNear(world, [[0, 0, 1, 1]], { x: 0, y: 0 })).toEqual([{ x: 0.5, y: 0.5 }]);
    expect(walkableTilesNear({ w: 2, h: 2, block: new Uint8Array([1, 1, 1, 1]) }, [[0, 0, 2, 2]], { x: 1, y: 1 })).toEqual([]);
  });
  it('says whether a point is inside any rect', () => {
    expect(inRects([[1, 1, 3, 3], [5, 5, 6, 6]], { x: 5.5, y: 5.5 })).toBe(true);
    expect(inRects([[1, 1, 3, 3]], { x: 3, y: 2 })).toBe(false);
  });
});

describe('canvas boxes', () => {
  const page = () => state({ pieces: [{ id: '#viewToggle', box: box(800, 10, 150, 40) }, { id: '#chat', box: box(10, 500, 300, 90) }], pairTop: {} });

  it('adds what the page publishes (the room label), always under the page', () => {
    const s = page();
    s.pieces.push({ id: '#placeChip', box: box(380, 290, 200, 40) });
    addCanvasPieces(s, [{ id: 'mapLabel', x: 400, y: 300, w: 80, h: 20 }]);
    expect(s.pieces.slice(3)).toEqual([{ id: 'mapLabel', box: box(400, 300, 80, 20), fullScreen: false, beneath: false, source: 'uicheck' }]);
    expect(s.pairTop).toEqual({ '#placeChip|mapLabel': '#placeChip' });
  });

  it('adds nothing without boxes (the small map is a page element now, measured as #minimap)', () => {
    const s = page();
    addCanvasPieces(s, null);
    addCanvasPieces(s, []);
    expect(s.pieces).toHaveLength(2);
    expect(s.pairTop).toEqual({});
  });

  it('ignores pieces under a full-screen screen', () => {
    const s = state({ pieces: [{ id: '#bar', box: box(300, 500, 400, 56), beneath: true }], pairTop: {} });
    addCanvasPieces(s, [{ id: 'mapLabel', x: 400, y: 510, w: 80, h: 20 }]);
    expect(s.pairTop).toEqual({});
  });
});
