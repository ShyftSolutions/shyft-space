import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAT_HOLD_TEXT, JOINING_MS, NEARBY_REFUSED, NOBODY_NEAR_TEXT, NO_DRAFT, SentNearby,
  chatEnter, chatTarget, conversationStarted, draftTyped, linkState, switchPressed, switchView, type ChatPlace, type Draft,
} from '../../src/chat-target';

describe('linkState (how far a fresh connection is from knowing who is nearby)', () => {
  it('is off while the page is not online, whatever else is known', () => {
    expect(linkState({ online: false, firstLinksAt: null, now: 5000 })).toBe('off');
    expect(linkState({ online: false, firstLinksAt: 100, now: 5000 })).toBe('off');
  });

  it('is joining while no links message has come on this connection', () => {
    expect(linkState({ online: true, firstLinksAt: null, now: 0 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: null, now: 60_000 })).toBe('joining');
  });

  it('is joining until 1,000 ms after the first links message, and on from then', () => {
    expect(JOINING_MS).toBe(1000);
    expect(linkState({ online: true, firstLinksAt: 2000, now: 2000 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 2999 })).toBe('joining');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 3000 })).toBe('on');
    expect(linkState({ online: true, firstLinksAt: 2000, now: 90_000 })).toBe('on');
  });

  it('goes back to joining when the time is reset on a loss and a new connection starts', () => {
    expect(linkState({ online: true, firstLinksAt: 2000, now: 10_000 })).toBe('on');
    expect(linkState({ online: false, firstLinksAt: 2000, now: 10_100 })).toBe('off');
    expect(linkState({ online: true, firstLinksAt: null, now: 10_200 })).toBe('joining');
  });
});

describe('chatEnter (what Enter in the chat box does)', () => {
  it('holds the line while joining: text and focus stay, nothing is sent, the notice shows', () => {
    expect(chatEnter('joining', 'hello')).toEqual({ kind: 'hold', notice: CHAT_HOLD_TEXT });
  });

  it('says the exact sentence', () => {
    expect(CHAT_HOLD_TEXT).toBe('Still connecting. Your line is here; press Enter again in a moment.');
  });

  it('sends once the links are known, and shows a line only to yourself while off', () => {
    expect(chatEnter('on', 'hello')).toEqual({ kind: 'send' });
    expect(chatEnter('off', 'hello')).toEqual({ kind: 'local' });
  });

  it('an empty box just closes, in every state, and takes the notice away', () => {
    for (const s of ['off', 'joining', 'on'] as const) {
      expect(chatEnter(s, '')).toEqual({ kind: 'close' });
    }
  });
});

// A line typed to the people nearby must never reach the whole office because they walked off before Enter.
const FOR_NEARBY: Draft = { nearby: true, office: false };
const PICKED_OFFICE: Draft = { nearby: true, office: true };
const HELD = { kind: 'hold', notice: NOBODY_NEAR_TEXT };
const PLACES: ChatPlace[] = ['open', 'private', null];

describe('draftTyped (which lines are for the people nearby)', () => {
  it('marks a line on any input during an open-floor conversation with the switch on Nearby, also one begun before it', () => {
    expect(draftTyped(NO_DRAFT, { text: 'h', conversation: 'open', chatTo: 'nearby' })).toEqual(FOR_NEARBY);
  });

  it('does not mark it alone, in a room or at a desk, or with the switch on Office', () => {
    expect(draftTyped(NO_DRAFT, { text: 'h', conversation: null, chatTo: 'nearby' })).toEqual(NO_DRAFT);
    expect(draftTyped(NO_DRAFT, { text: 'h', conversation: 'private', chatTo: 'nearby' })).toEqual(NO_DRAFT);
    expect(draftTyped(NO_DRAFT, { text: 'h', conversation: 'open', chatTo: 'office' })).toEqual(NO_DRAFT);
  });

  it('stays marked, and stays picked, while more is typed after the others have gone', () => {
    for (const d of [FOR_NEARBY, PICKED_OFFICE]) expect(draftTyped(d, { text: 'hi', conversation: null, chatTo: 'nearby' })).toEqual(d);
  });

  it('is forgotten when the box is emptied', () => {
    for (const conversation of PLACES) for (const text of ['', '  ']) {
      expect(draftTyped(PICKED_OFFICE, { text, conversation, chatTo: 'nearby' })).toEqual(NO_DRAFT);
    }
  });
});

describe('chatTarget (who a line goes to on Enter)', () => {
  it('holds a line for the people nearby on the plain open floor with nobody near', () => {
    expect(chatTarget({ draft: FOR_NEARBY, conversation: null, chatTo: 'nearby', openFloor: true })).toEqual(HELD);
    expect(NOBODY_NEAR_TEXT).toBe('Nobody is near enough to hear that. Pick Office to tell everyone.');
  });

  it('sends it to the people nearby everywhere else: in a room, at a desk, in a conversation', () => {
    expect(chatTarget({ draft: FOR_NEARBY, conversation: null, chatTo: 'nearby', openFloor: false })).toEqual({ kind: 'send', to: 'nearby' });
    expect(chatTarget({ draft: FOR_NEARBY, conversation: 'open', chatTo: 'nearby', openFloor: true })).toEqual({ kind: 'send', to: 'nearby' });
    expect(chatTarget({ draft: FOR_NEARBY, conversation: 'private', chatTo: 'nearby', openFloor: false })).toEqual({ kind: 'send', to: 'nearby' });
  });

  it('never gives office for it without a pick, whatever else is true', () => {
    for (const conversation of PLACES) for (const chatTo of ['nearby', 'office'] as const) for (const openFloor of [true, false]) {
      expect(chatTarget({ draft: FOR_NEARBY, conversation, chatTo, openFloor })).not.toMatchObject({ to: 'office' });
    }
  });

  it('goes to the office once Office is picked for it', () => {
    expect(chatTarget({ draft: PICKED_OFFICE, conversation: null, chatTo: 'nearby', openFloor: true })).toEqual({ kind: 'send', to: 'office' });
  });

  it('leaves every other line as it was: the switch in a conversation, the office without one', () => {
    for (const openFloor of [true, false]) {
      for (const chatTo of ['nearby', 'office'] as const) {
        expect(chatTarget({ draft: NO_DRAFT, conversation: null, chatTo, openFloor })).toEqual({ kind: 'send', to: 'office' });
        expect(chatTarget({ draft: NO_DRAFT, conversation: 'open', chatTo, openFloor })).toEqual({ kind: 'send', to: chatTo });
        expect(chatTarget({ draft: NO_DRAFT, conversation: 'private', chatTo, openFloor })).toEqual({ kind: 'send', to: chatTo });
      }
    }
  });
});

describe('the Nearby / Office switch', () => {
  it('shows in an open-floor conversation, and without one only while a line for the people nearby waits', () => {
    expect(switchView({ draft: NO_DRAFT, conversation: 'open', chatTo: 'office' })).toEqual({ shown: true, scope: 'office' });
    expect(switchView({ draft: NO_DRAFT, conversation: null, chatTo: 'nearby' }).shown).toBe(false);
    expect(switchView({ draft: FOR_NEARBY, conversation: null, chatTo: 'nearby' })).toEqual({ shown: true, scope: 'nearby' });
    expect(switchView({ draft: FOR_NEARBY, conversation: 'private', chatTo: 'nearby' }).shown).toBe(false);
  });

  it('always shows where the line would go when it can be sent', () => {
    for (const draft of [NO_DRAFT, FOR_NEARBY, PICKED_OFFICE]) for (const conversation of PLACES) for (const chatTo of ['nearby', 'office'] as const) {
      const view = switchView({ draft, conversation, chatTo });
      const target = chatTarget({ draft, conversation, chatTo, openFloor: true });
      if (view.shown && target.kind === 'send') expect(target.to).toBe(view.scope);
    }
  });

  it('Office picked for a waiting line counts for that line only, and can be taken back', () => {
    const picked = switchPressed({ draft: FOR_NEARBY, conversation: null, chatTo: 'nearby', text: 'hi' });
    expect(picked).toEqual({ draft: PICKED_OFFICE, chatTo: 'nearby' });
    expect(switchPressed({ ...picked, conversation: null, text: 'hi' })).toEqual({ draft: FOR_NEARBY, chatTo: 'nearby' });
  });

  it('a conversation that starts before the line is sent starts on Nearby, and the line is for the people nearby again', () => {
    const draft = conversationStarted(PICKED_OFFICE);
    expect(draft).toEqual(FOR_NEARBY);
    expect(conversationStarted(NO_DRAFT)).toEqual(NO_DRAFT);
    expect(switchView({ draft, conversation: 'open', chatTo: 'nearby' })).toEqual({ shown: true, scope: 'nearby' });
  });

  it('in a conversation it stays as picked, for the line in the box too', () => {
    expect(switchPressed({ draft: FOR_NEARBY, conversation: 'open', chatTo: 'nearby', text: 'hi' })).toEqual({ draft: NO_DRAFT, chatTo: 'office' });
    expect(switchPressed({ draft: NO_DRAFT, conversation: 'open', chatTo: 'office', text: 'hi' })).toEqual({ draft: FOR_NEARBY, chatTo: 'nearby' });
    expect(switchPressed({ draft: NO_DRAFT, conversation: 'open', chatTo: 'office', text: '' })).toEqual({ draft: NO_DRAFT, chatTo: 'nearby' });
  });
});

describe('SentNearby (which line the server refused)', () => {
  it('gives back the oldest line that has no answer yet', () => {
    const sent = new SentNearby();
    sent.add('one');
    sent.add('two');
    sent.add('three');
    sent.heard('one');
    expect(sent.refused()).toBe('two');
    expect(sent.refused()).toBe('three');
    expect(sent.refused()).toBeUndefined();
  });

  it('an answer also settles the lines before it, and another line settles none', () => {
    const sent = new SentNearby();
    sent.add('never answered');
    sent.add('two');
    sent.add('three');
    sent.heard('something else');
    sent.heard('two');
    expect(sent.refused()).toBe('three');
  });

  it('forgets them when the connection goes', () => {
    const sent = new SentNearby();
    sent.add('one');
    sent.clear();
    expect(sent.refused()).toBeUndefined();
  });

  it("knows the server's sentence", () => {
    expect(fs.readFileSync(path.resolve(__dirname, '../../server/app.ts'), 'utf8')).toContain(`text: '${NEARBY_REFUSED}'`);
  });
});

// The wiring (source-level: src/main.ts needs a page).
describe('the waiting line in src/main.ts', () => {
  const main = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
  const enter = main.slice(main.indexOf("chatInput.addEventListener('keydown'"), main.indexOf('/** Opens or closes build mode.'));
  const press = main.slice(main.indexOf("chatScopeBtn.addEventListener('keydown'"), main.indexOf('// The Chat button opens'));

  it('asks chatTarget at the one place where a chat line goes out', () => {
    expect(main.match(/t: 'chat', text/g)).toHaveLength(1);
    expect(enter).toMatch(/chatTarget\(/);
    expect(enter).toMatch(/net\.send\(\{ t: 'chat', text, to: target\.to \}\)/);
  });

  it('a held-down Enter sends nothing: the press that picked Office must not also send the line', () => {
    expect(enter).toMatch(/if \(e\.repeat\) return;/);
  });

  it('the switch keeps its own Enter, Space and Tab (the game would open the chat, jump or swallow them), and gives the focus back to the box', () => {
    expect(press).toMatch(/\['Enter', 'NumpadEnter', 'Space'\]\.includes\(e\.code\)[\s\S]{0,80}stopPropagation\(\)/);
    expect(press).toMatch(/'Tab' && !e\.shiftKey/);
    expect(press).toMatch(/chatInput\.focus\(\)/);
  });
});
