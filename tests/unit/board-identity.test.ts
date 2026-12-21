import { describe, expect, it } from 'vitest';
import { boardIdentity } from '../../server/board';

// Who a board page books as. With sign-in on the connection's account decides and the page's hello is never read; with
// sign-in off the hello is read as `join` reads it: a uuid member id (lower-cased) books, anything else is a guest.

const A = '0b6c2f4e-3d1a-4c5b-9e8f-7a6b5c4d3e2f';
const B = '1c7d3a5f-4e2b-4d6c-8f9a-8b7c6d5e4f30';
let n = 0;
const eph = () => `eph-${++n}`;

describe('boardIdentity', () => {
  it('with an account, books as the account: the hello naming another member and another name is ignored', () => {
    const r = boardIdentity(true, { memberId: A, name: 'Alex Morgan' }, { memberId: B, name: 'Mallory' }, eph);
    expect(r).toEqual({ memberId: A, name: 'Alex', guest: false });
  });

  it('with an account and no hello fields at all, the same', () => {
    expect(boardIdentity(true, { memberId: A, name: 'Alex Morgan' }, {}, eph)).toEqual({ memberId: A, name: 'Alex', guest: false });
  });

  it('a nameless account books as "Colleague", as in the office', () => {
    expect(boardIdentity(true, { memberId: A, name: 'Shyft colleague' }, { name: 'Mallory' }, eph)).toMatchObject({ name: 'Colleague' });
  });

  it('sign-in on with no account is refused, whatever the hello says', () => {
    expect(boardIdentity(true, undefined, { memberId: A, name: 'Alex' }, eph)).toBe('refuse');
    expect(boardIdentity(true, undefined, {}, eph)).toBe('refuse');
  });

  it('sign-in off with a uuid books as that member, not a guest', () => {
    expect(boardIdentity(false, undefined, { memberId: A, name: 'Jesse Schulz' }, eph)).toEqual({ memberId: A, name: 'Jesse', guest: false });
  });

  it('sign-in off lower-cases the member id, as join does: one owner for page and office', () => {
    expect(boardIdentity(false, undefined, { memberId: A.toUpperCase(), name: 'Jesse' }, eph)).toMatchObject({ memberId: A, guest: false });
  });

  it('sign-in off with a missing, non-uuid, number or overlong member id is a guest', () => {
    for (const memberId of [undefined, 'not-a-uuid', 42, 'a'.repeat(300), `${A}x`, null, {}]) {
      const r = boardIdentity(false, undefined, { memberId, name: 'Sam' }, eph);
      expect(r).not.toBe('refuse');
      if (r === 'refuse') continue;
      expect(r.guest).toBe(true);
      expect(r.memberId).toMatch(/^eph-\d+$/);
    }
  });

  it('a hello that is no object at all is a guest with sign-in off', () => {
    for (const hello of [undefined, null, 7, 'x', []]) {
      const r = boardIdentity(false, undefined, hello, eph);
      expect(r !== 'refuse' && r.guest).toBe(true);
    }
  });

  it('cleans the name as the office does: control characters out, "Guest" when nothing is left', () => {
    expect(boardIdentity(false, undefined, { memberId: A, name: 'Je\u0000ss\u001be Schulz' }, eph)).toMatchObject({ name: 'Jesse' });
    expect(boardIdentity(false, undefined, { memberId: A, name: '\u0007' }, eph)).toMatchObject({ name: 'Guest' });
    expect(boardIdentity(false, undefined, { memberId: A, name: 12 }, eph)).toMatchObject({ name: '12' });
    expect(boardIdentity(false, undefined, { memberId: A }, eph)).toMatchObject({ name: 'Guest' });
  });
});
