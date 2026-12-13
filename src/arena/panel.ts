// The Arena button's panel (start, join, leave, and the host's controls) and the banner everyone else sees.
import { MAX_PLAYERS, MIN_PLAYERS } from '../../shared/arena';
import type { ClientMsg } from '../../shared/protocol';
import { TEAM_COLOR, TEAM_NAME, type ArenaClient } from './client';
import { arenaPanelPlan } from './panel-plan';

export class ArenaPanel {
  private open = false;
  private key = '';

  constructor(
    private panel: HTMLElement,
    private banner: HTMLElement,
    private arena: ArenaClient,
    private deps: { send: (m: ClientMsg) => void; nameOf: (id: string) => string; beforeJoin: () => void; confirm: (text: string) => boolean },
  ) {}

  toggle() {
    this.open = !this.open;
    this.key = '';
  }

  close() {
    this.open = false;
    this.panel.hidden = true;
  }

  private op(op: Extract<ClientMsg, { t: 'arena' }>['op']) {
    if (op === 'start' || op === 'join') this.deps.beforeJoin();
    this.deps.send({ t: 'arena', op });
  }

  /** Call when the match changes, and now and then for the countdown. */
  update() {
    const a = this.arena;
    const m = a.match;
    const score = m ? `${TEAM_NAME.blue} ${m.wins.blue} – ${m.wins.orange} ${TEAM_NAME.orange}` : '';

    const plan = arenaPanelPlan({
      enabled: a.enabled,
      match: m && { phase: m.phase, host: m.host, round: m.round, score },
      inMatch: a.inMatch(),
      isHost: !!m && m.host === a.me,
      playerCount: a.playerCount,
      maxPlayers: MAX_PLAYERS,
      minPlayers: MIN_PLAYERS,
    });

    // Everyone not in the match sees a banner while one runs.
    const watching = !!m && !a.inMatch();
    this.banner.hidden = !watching;
    if (watching && m) {
      const key = `${score}|${plan.bannerJoin}|${a.enabled}`;
      if (this.banner.dataset.key !== key) {
        this.banner.dataset.key = key;
        this.banner.replaceChildren(document.createTextNode(`Office Arena: ${score}`));
        if (plan.bannerJoin) {
          const join = Object.assign(document.createElement('button'), { textContent: 'Join', type: 'button' });
          join.onclick = () => {
            this.op('join');
            join.blur();
          };
          this.banner.append(document.createTextNode(' · '), join);
        }
      }
    }

    this.panel.hidden = !this.open;
    if (!this.open) return;
    const key = JSON.stringify([m && [m.phase, m.host, m.teams, m.wins, m.round], a.inMatch(), a.enabled]);
    if (key === this.key) return;
    this.key = key;
    this.panel.replaceChildren();
    const head = Object.assign(document.createElement('div'), { className: 'head', textContent: 'Office Arena' });
    this.panel.append(head);
    const add = (label: string, op: Extract<ClientMsg, { t: 'arena' }>['op'], opts: { primary?: boolean; disabled?: boolean; title?: string; ask?: string } = {}) => {
      const b = Object.assign(document.createElement('button'), { textContent: label, type: 'button', disabled: !!opts.disabled, title: opts.title ?? '' });
      if (opts.primary) b.className = 'on';
      b.onclick = () => {
        b.blur();
        if (opts.ask && !this.deps.confirm(opts.ask)) return;
        this.op(op);
      };
      this.panel.append(b);
    };
    const note = (text: string) => this.panel.append(Object.assign(document.createElement('div'), { className: 'sys', textContent: text }));

    for (const text of plan.notes) note(text);
    for (const b of plan.buttons) add(b.label, b.op, b);
    if (plan.showTeams && m) {
      for (const team of ['blue', 'orange'] as const) {
        const ids = Object.keys(m.teams).filter((id) => m.teams[id] === team);
        const line = Object.assign(document.createElement('div'), { className: 'arenaTeam' });
        line.style.color = TEAM_COLOR[team];
        line.textContent = `${TEAM_NAME[team]}: ${ids.map((id) => this.deps.nameOf(id) + (id === m.host ? ' (host)' : '')).join(', ') || 'no one yet'}`;
        this.panel.append(line);
      }
    }
  }
}
