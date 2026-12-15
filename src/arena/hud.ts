// The player's heads-up display for Office Arena (a DOM overlay, hidden outside a match).
import { GEAR, isGearId } from '../../shared/arena';
import { phaseParts } from './scoreLine';
import { TEAM_COLOR, TEAM_NAME, type ArenaClient } from './client';


export class ArenaHud {
  private el: Record<string, HTMLElement> = {};
  /** The score line. It lives in the pills zone (the one line under the top edge, in the middle), not in the full-screen layer. */
  private top: HTMLElement;
  /** The health box. It lives in the bottom-centre zone (next to the chat and the corner buttons), not in the full-screen layer. */
  private bottom: HTMLElement;

  constructor(
    private root: HTMLElement,
    private arena: ArenaClient,
    private nameOf: (id: string) => string,
    bottomHost: HTMLElement = document.querySelector<HTMLElement>('[data-hud-zone="bottom-centre"]') ?? root,
    topHost: HTMLElement = document.querySelector<HTMLElement>('[data-hud-zone="pills"]') ?? root,
  ) {
    root.innerHTML = `
      <div id="ahCross"><i></i></div>
      <div id="ahHit"></div>
      <div id="ahHurt"></div>
      <div id="ahFlash"></div>
      <div id="ahBanner"></div>
      <div id="ahTagged"></div>`;
    this.top = document.createElement('div');
    this.top.className = 'ahTop';
    this.top.hidden = true;
    this.top.innerHTML = '<span id="ahBlue"></span><span id="ahPhase"></span><span id="ahClock"></span><span id="ahOrange"></span>';
    topHost.append(this.top);
    this.bottom = document.createElement('div');
    this.bottom.className = 'ahBottom';
    this.bottom.hidden = true;
    this.bottom.innerHTML = `
      <div class="ahBars">
        <div class="ahBar"><b>HP</b><span><i id="ahHealth"></i></span><em id="ahHealthNum"></em></div>
        <div class="ahBar"><b>AR</b><span><i id="ahArmour"></i></span><em id="ahArmourNum"></em></div>
      </div>
      <div class="ahInfo"><span id="ahGear"></span><span id="ahMoney"></span><span class="ahKeys" id="ahKeys"></span></div>`;
    bottomHost.append(this.bottom);
    for (const e of [...root.querySelectorAll<HTMLElement>('[id]'), ...this.top.querySelectorAll<HTMLElement>('[id]'), ...this.bottom.querySelectorAll<HTMLElement>('[id]')]) this.el[e.id] = e;
  }

  /** Call every frame: it only touches the page when something changed. */
  update(now: number) {
    const a = this.arena;
    const show = a.inMatch();
    this.root.hidden = !show;
    this.top.hidden = !show;
    this.bottom.hidden = !show;
    if (!show || !a.match) return;
    const m = a.match;
    const set = (id: string, text: string) => {
      if (this.el[id].textContent !== text) this.el[id].textContent = text;
    };
    set('ahBlue', `${TEAM_NAME.blue} ${m.wins.blue}`);
    set('ahOrange', `${m.wins.orange} ${TEAM_NAME.orange}`);
    this.el.ahBlue.style.color = TEAM_COLOR.blue;
    this.el.ahOrange.style.color = TEAM_COLOR.orange;
    // The words (round, phase) and the countdown are two parts: the words give way first, the clock never does.
    const parts = phaseParts(m.phase, m.round, a.endsIn(now));
    set('ahPhase', parts.words);
    set('ahClock', parts.clock);
    this.el.ahClock.hidden = parts.clock === '';
    const full = parts.clock ? `${parts.words} ${parts.clock}` : parts.words;
    if (this.el.ahPhase.title !== full) this.el.ahPhase.title = full; // the full text when the words are too narrow for it

    const y = a.you;
    const health = y?.health ?? 100, armour = y?.armour ?? 0;
    this.el.ahHealth.style.width = `${health}%`;
    this.el.ahArmour.style.width = `${(armour / 50) * 100}%`;
    set('ahHealthNum', String(health));
    set('ahArmourNum', String(armour));
    set('ahGear', y && isGearId(y.gear) ? GEAR[y.gear].name : '');
    set('ahMoney', y ? `$${y.money}` : '');
    set('ahKeys', m.phase === 'buy' ? 'B shop · hold K scoreboard' : 'hold K scoreboard');

    this.el.ahCross.hidden = !(m.phase === 'play' && a.isAlive(a.me));
    this.el.ahHit.classList.toggle('on', now < a.hitMarkerUntil);
    this.el.ahHurt.classList.toggle('on', now < a.hurtUntil);
    this.el.ahFlash.classList.toggle('on', now < a.flashUntil);

    let banner = '';
    if (m.phase === 'roundEnd') banner = m.lastWinner && m.lastWinner !== 'draw' ? `${TEAM_NAME[m.lastWinner]} Team wins the round` : 'Round drawn';
    else if (m.phase === 'matchEnd') banner = `${m.wins.blue > m.wins.orange ? TEAM_NAME.blue : TEAM_NAME.orange} Team wins the match`;
    set('ahBanner', banner);
    const target = a.spectateTarget();
    set('ahTagged', a.spectating() ? `Tagged${a.taggedBy ? ` by ${this.nameOf(a.taggedBy)}` : ''} · spectating ${target ? this.nameOf(target) : 'a teammate'} (click to switch)` : '');
  }
}
