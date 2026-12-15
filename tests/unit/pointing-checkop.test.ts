import { describe, expect, it } from 'vitest';
import { checkOp, isSessionId } from '../../shared/pointing';

const SID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('checkOp accepts each op and drops extra fields', () => {
  it.each([
    [{ op: 'new', x: 1 }, { op: 'new' }],
    [{ op: 'new', carry: SID, x: 1 }, { op: 'new', carry: SID }],
    [{ op: 'start', x: 1 }, { op: 'start' }],
    [{ op: 'end' }, { op: 'end' }],
    [{ op: 'discard', session: 'x', all: true }, { op: 'discard' }],
    [{ op: 'host', to: 'p2', member: 'm' }, { op: 'host', to: 'p2' }],
    [{ op: 'skipPerson', p: 'p3', skipped: true }, { op: 'skipPerson', p: 'p3', skipped: true }],
    [{ op: 'endTurn' }, { op: 'endTurn' }],
    [{ op: 'skipTask' }, { op: 'skipTask' }],
    [{ op: 'stack', on: false }, { op: 'stack', on: false }],
    [{ op: 'jira', url: ' https://x.atlassian.net ' }, { op: 'jira', url: 'https://x.atlassian.net' }],
    [{ op: 'jira', url: '' }, { op: 'jira', url: '' }],
    [{ op: 'scale', session: SID, scale: 'tshirt' }, { op: 'scale', session: SID, scale: 'tshirt' }],
    [
      { op: 'columnPoints', session: SID, column: 'c4', points: 20 },
      { op: 'columnPoints', session: SID, column: 'c4', points: 20 },
    ],
    [
      { op: 'columnPoints', session: SID, column: 'c4', points: null },
      { op: 'columnPoints', session: SID, column: 'c4', points: null },
    ],
    [{ op: 'move', task: 't1', to: { column: 'c2' } }, { op: 'move', task: 't1', to: { column: 'c2' } }],
    [{ op: 'move', task: 't1', to: { gap: 0 } }, { op: 'move', task: 't1', to: { gap: 0 } }],
    [{ op: 'move', task: 't1', to: { queue: true } }, { op: 'move', task: 't1', to: { queue: true } }],
    [
      { op: 'move', task: 't1', to: { queue: true, index: 3, extra: 1 } },
      { op: 'move', task: 't1', to: { queue: true, index: 3 } },
    ],
    [
      { op: 'addTask', key: ' A-1 ', title: ' Hello ', description: 'two\r\nlines' },
      { op: 'addTask', key: 'A-1', title: 'Hello', description: 'two\nlines' },
    ],
    [{ op: 'addTask', key: 'A-1', title: 'Hi' }, { op: 'addTask', key: 'A-1', title: 'Hi' }],
    [{ op: 'deleteTask', task: 't9' }, { op: 'deleteTask', task: 't9' }],
    [{ op: 'samples' }, { op: 'samples' }],
    [{ op: 'tag', task: 't1', tag: 'blocked' }, { op: 'tag', task: 't1', tag: 'blocked' }],
    [{ op: 'tag', task: 't1', tag: null }, { op: 'tag', task: 't1', tag: null }],
    [{ op: 'newTag', name: ' Spike ', color: 'blue' }, { op: 'newTag', name: 'Spike', color: 'blue' }],
    [
      { op: 'newTag', name: 'Spike', color: 'cyan', task: 't2' },
      { op: 'newTag', name: 'Spike', color: 'cyan', task: 't2' },
    ],
    [{ op: 'deleteTag', tag: 'g7' }, { op: 'deleteTag', tag: 'g7' }],
    [{ op: 'comment', task: 't1', text: ' needs API ' }, { op: 'comment', task: 't1', text: 'needs API' }],
    [{ op: 'detail', task: 't1' }, { op: 'detail', task: 't1' }],
    [{ op: 'sync' }, { op: 'sync' }],
    [{ op: 'report', id: SID }, { op: 'report', id: SID }],
  ])('%j', (raw, want) => {
    expect(checkOp(raw)).toEqual(want);
  });
});

describe('checkOp refuses', () => {
  it.each([
    ['not an object', 'start'],
    ['null', null],
    ['an array', ['start']],
    ['an unknown op', { op: 'explode' }],
    ['a missing op', {}],
    ['host to a bad pid', { op: 'host', to: 'P 2' }],
    ['host to a missing pid', { op: 'host' }],
    ['skipPerson without a boolean', { op: 'skipPerson', p: 'p1', skipped: 'yes' }],
    ['stack without a boolean', { op: 'stack', on: 1 }],
    ['a javascript: Jira URL', { op: 'jira', url: 'javascript:alert(1)' }],
    ['an ftp Jira URL', { op: 'jira', url: 'ftp://x' }],
    ['an over-long Jira URL', { op: 'jira', url: `https://x.io/${'a'.repeat(2050)}` }],
    ['a Jira URL that is not text', { op: 'jira', url: 5 }],
    ['an unknown scale', { op: 'scale', session: SID, scale: 'roman' }],
    ['scale without a session id', { op: 'scale', scale: 'linear' }],
    ['columnPoints of 1e9', { op: 'columnPoints', session: SID, column: 'c1', points: 1e9 }],
    ['columnPoints below zero', { op: 'columnPoints', session: SID, column: 'c1', points: -1 }],
    ['columnPoints not whole', { op: 'columnPoints', session: SID, column: 'c1', points: 2.5 }],
    ['columnPoints of NaN', { op: 'columnPoints', session: SID, column: 'c1', points: Number.NaN }],
    ['move without a target', { op: 'move', task: 't1' }],
    ['move to two targets', { op: 'move', task: 't1', to: { column: 'c1', gap: 1 } }],
    ['move to a gap past 500', { op: 'move', task: 't1', to: { gap: 501 } }],
    ['move to a fractional gap', { op: 'move', task: 't1', to: { gap: 1.5 } }],
    ['move to a queue index below 0', { op: 'move', task: 't1', to: { queue: true, index: -1 } }],
    ['move to queue: false', { op: 'move', task: 't1', to: { queue: false } }],
    ['move of a task id with a slash', { op: 'move', task: '../t1', to: { gap: 0 } }],
    ['move of an over-long task id', { op: 'move', task: 't'.repeat(33), to: { gap: 0 } }],
    ['addTask with an empty title', { op: 'addTask', key: 'A-1', title: '   ' }],
    ['addTask without a key', { op: 'addTask', title: 'x' }],
    ['addTask with a number title', { op: 'addTask', key: 'A', title: 7 }],
    ['tag with a non-id tag', { op: 'tag', task: 't1', tag: 'Blocked!' }],
    ['tag without the tag field', { op: 'tag', task: 't1' }],
    ['newTag in black', { op: 'newTag', name: 'x', color: 'black' }],
    ['newTag with an empty name', { op: 'newTag', name: ' ', color: 'red' }],
    ['newTag for a bad task id', { op: 'newTag', name: 'x', color: 'red', task: 'T#1' }],
    ['an empty comment', { op: 'comment', task: 't1', text: '' }],
    ['a comment that is not text', { op: 'comment', task: 't1', text: { a: 1 } }],
    ['detail without a task', { op: 'detail' }],
    ['deleteTask of a bad id', { op: 'deleteTask', task: 'T1' }],
    ['deleteTag without a tag', { op: 'deleteTag' }],
    ['report of a path', { op: 'report', id: '../x' }],
    ['report of a 37-char id', { op: 'report', id: `${SID}0` }],
    ['report of an uppercase uuid', { op: 'report', id: SID.toUpperCase() }],
    ['new carrying a path', { op: 'new', carry: '../x' }],
    ['new carrying a 37-char id', { op: 'new', carry: `${SID}0` }],
    ['new carrying an uppercase uuid', { op: 'new', carry: SID.toUpperCase() }],
    ['new carrying null', { op: 'new', carry: null }],
    ['new carrying a number', { op: 'new', carry: 7 }],
  ])('%s', (_why, raw) => {
    expect(checkOp(raw)).toBeNull();
  });
});

describe('checkOp clamps over-long text', () => {
  it('cuts keys, titles, descriptions, tag names and comments to the limits', () => {
    expect(checkOp({ op: 'addTask', key: 'k'.repeat(80), title: 't'.repeat(900), description: 'd'.repeat(6000) })).toEqual({
      op: 'addTask',
      key: 'k'.repeat(50),
      title: 't'.repeat(500),
      description: 'd'.repeat(5000),
    });
    expect(checkOp({ op: 'newTag', name: 'n'.repeat(80), color: 'red' })).toEqual({
      op: 'newTag',
      name: 'n'.repeat(50),
      color: 'red',
    });
    expect(checkOp({ op: 'comment', task: 't1', text: 'c'.repeat(7000) })).toEqual({
      op: 'comment',
      task: 't1',
      text: 'c'.repeat(5000),
    });
  });

  it('removes control characters from one-line text', () => {
    expect(checkOp({ op: 'addTask', key: 'A\u0000-1', title: 'one\ntwo' })).toEqual({
      op: 'addTask',
      key: 'A -1',
      title: 'one two',
    });
  });
});

describe('isSessionId', () => {
  it('is a lowercase uuid only', () => {
    expect(isSessionId(SID)).toBe(true);
    expect(isSessionId(SID.toUpperCase())).toBe(false);
    expect(isSessionId('../x')).toBe(false);
    expect(isSessionId(`${SID}0`)).toBe(false);
    expect(isSessionId(5)).toBe(false);
  });
});
