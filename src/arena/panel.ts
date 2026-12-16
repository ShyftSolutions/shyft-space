// The Arena button's panel (start, join, leave, and the host's controls) and the banner everyone else sees.
import { MAX_PLAYERS, MIN_PLAYERS } from '../../shared/arena';
import type { ClientMsg } from '../../shared/protocol';
import { hudPanels } from '../hudPanels';
import { TEAM_COLOR, TEAM_NAME, type ArenaClient } from './client';
import { arenaPanelPlan } from './panel-plan';

export class ArenaPanel {
  private key = '';

  constructor(
    private panel: HTMLElement,
    private banner: HTMLElement,
    private arena: ArenaClient,
    private deps: {
      send: (m: ClientMsg) => void;
      nameOf: (id: string) => string;
      confirm: (text: string) => boolean;
      /** Quake, played alone: whether it is set up here, asking again, and starting it. */
      quake: { installed: () => boolean; ask: () => void; play: () => void };
    },
  ) {
    // The panel shares the top-right spot (src/hudPanels.ts), which owns whether it is open: update() never re-shows it on its own.
    hudPanels.registerSide('arena', {
      open: () => {
        this.key = '';
        this.deps.quake.ask(); // answered a moment later: update() then shows the Quake part
        this.update();
      },
      close: () => {
        this.panel.hidden = true;
      },
    });
  }

  private get open() {
    return hudPanels.isOpen('arena');
  }

  toggle() {
    hudPanels.toggle('arena');
  }

  close() {
    hudPanels.close('arena');
  }

  private op(op: Extract<ClientMsg, { t: 'arena' }>['op']) {
    if ((op === 'start' || op === 'join') && !hudPanels.canEnterMatch()) return; // Customize desk would lose its changes
    this.deps.send({ t: 'arena', op });
  }

  /** Leaves the match you are in (the bar's Leave match button; the same message as Leave in the panel). */
  leave() {
    this.op('leave');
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
      quakeInstalled: this.deps.quake.installed(),
    });

    // Everyone not in the match sees a banner while one runs.
    const watching = !!m && !a.inMatch();
    this.banner.hidden = !watching;
    if (watching && m) {
      const key = `${score}|${plan.bannerJoin}|${a.enabled}`;
      if (this.banner.dataset.key !== key) {
        this.banner.dataset.key = key;
        // The text is its own part so it can give way (an ellipsis) while the dot and Join stay whole.
        const text = Object.assign(document.createElement('span'), { className: 'abText', textContent: `Office Arena: ${score}`, title: `Office Arena: ${score}` });
        this.banner.replaceChildren(text);
        if (plan.bannerJoin) {
          const join = Object.assign(document.createElement('button'), { textContent: 'Join', type: 'button' });
          join.onclick = () => {
            this.op('join');
            join.blur();
          };
          this.banner.append(Object.assign(document.createElement('span'), { className: 'abDot', textContent: '·' }), join);
        }
      }
    }

    this.panel.hidden = !this.open;
    if (!this.open) return;
    const key = JSON.stringify([m && [m.phase, m.host, m.teams, m.wins, m.round], a.inMatch(), a.enabled, plan.quake !== null]); // the Quake part comes and goes without the match changing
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
    if (plan.quake) {
      const section = Object.assign(document.createElement('div'), { className: 'arenaQuake' });
      const b = Object.assign(document.createElement('button'), { textContent: plan.quake.button, type: 'button' });
      b.onclick = () => this.deps.quake.play();
      section.append(
        Object.assign(document.createElement('div'), { className: 'head', textContent: plan.quake.head }),
        Object.assign(document.createElement('div'), { className: 'sys', textContent: plan.quake.note }),
        b,
      );
      this.panel.append(section);
    }
  }
}
