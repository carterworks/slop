import '../ui/style.css';
import type { Game, GameEvent, Prompt } from '../game/game';
import { BREW_NOTES, FOUND, WEATHER } from './words';
import { MATERIAL, MATERIALS, SPELLS, spell, type Material } from '../game/spells';
import { PLACES, place } from '../world/places';
import { MATERIAL_COLOR } from '../render/items';
import { SPELL_COLOR } from '../render/effects';

const css = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(' ')})`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (html) e.innerHTML = html;
  return e;
}

export interface Settings {
  music: number;
  world: number;
  look: number;
  invert: boolean;
  quality: 'auto' | 'low' | 'medium' | 'high';
}

export interface Handlers {
  start(fresh: boolean): void;
  settings(s: Settings): void;
  /** A dialog opened or closed. */
  busy(on: boolean): void;
  home(): void;
  again(): void;
  page(): void;
}

export class Ui {
  private readonly hud = el('div', 'hud');
  private readonly dot = el('div', 'dot');
  private readonly promptBox = el('div', 'prompt');
  private readonly sayBox = el('div', 'say');
  private readonly card = el('div', 'card');
  private readonly belt = el('div', 'belt');
  private readonly sky = el('div', 'sky');
  private readonly keys = el('div', 'keys');
  private readonly dozeRing = el('div', 'doze', '<svg viewBox="0 0 90 90"><circle cx="45" cy="45" r="38" fill="none" stroke="#fff" stroke-width="3" pathLength="1" stroke-dasharray="0 1" stroke-linecap="round" transform="rotate(-90 45 45)"/></svg>');
  private readonly title = el('div', 'title');
  private readonly book = el('dialog', 'book');
  private readonly pause = el('dialog', 'pause');
  private readonly ending = el('div', 'ending');
  private readonly lines: { text: string; seconds: number; since: number }[] = [];
  private clock = 0;
  private sayLeft = 0;
  private cardLeft = 0;
  private picked: Material[] = [];
  private made = '';
  private atCauldron = false;
  private beltKey = '';
  private skyKey = '';
  private beginButton!: HTMLButtonElement;

  constructor(root: HTMLElement, private readonly game: Game, private readonly on: Handlers, private readonly settings: Settings, saved: boolean) {
    this.sayBox.setAttribute('role', 'status');
    this.hud.append(this.dot, this.promptBox, this.card, this.sayBox, this.belt, this.sky, this.keys, this.dozeRing);
    this.hud.dataset.off = '';
    this.keys.innerHTML = '<kbd>W A S D</kbd> walk &ensp;<kbd>Shift</kbd> hurry<br><kbd>Space</kbd> jump, and again in the air to glide<br><kbd>E</kbd> gather, use &ensp;<kbd>Click</kbd> cast<br><kbd>Wheel</kbd> choose a spell &ensp;<kbd>Tab</kbd> book<br>Hold <kbd>H</kbd> to doze home';
    this.title.innerHTML = '<h1>Bunny Wizard Game</h1><p>He has bought a small stone tower, sight unseen, in a valley nobody could find on a map. From the roof he can almost touch the moon. Almost.</p>';
    this.beginButton = el('button', '', 'Waking the valley…');
    this.beginButton.disabled = true;
    this.beginButton.onclick = () => this.on.start(false);
    this.title.append(this.beginButton);
    if (saved) {
      const fresh = el('button', '', 'Begin again');
      fresh.style.fontSize = '1.15rem';
      fresh.style.opacity = '0.75';
      // A second press is needed, since this forgets the old journey.
      fresh.onclick = () => (fresh.dataset.sure ? this.on.start(true) : ((fresh.dataset.sure = '1'), (fresh.textContent = 'Forget this journey and begin again?')));
      this.title.append(fresh);
    }
    this.ending.innerHTML = '<p>It turned out the moon was not very far away at all.</p><p>It had only been waiting for someone to come and give the pieces back.</p>';
    const stay = el('button', '', 'Go home and put the kettle on');
    stay.onclick = () => { delete this.ending.dataset.on; delete this.hud.dataset.off; this.on.again(); };
    this.ending.append(stay);
    this.buildPause();
    this.book.setAttribute('aria-label', 'Spellbook');
    for (const d of [this.book, this.pause]) d.addEventListener('close', () => this.on.busy(false));
    this.book.addEventListener('keydown', (e) => { 
      // At the cauldron Tab walks the buttons as usual. Elsewhere it shuts the book it opened,
      // and must stop here or the game would hear it and open the book again.
      if (e.code !== 'Tab' || this.atCauldron) return;
      e.preventDefault();
      e.stopPropagation();
      this.book.close();
    });
    root.append(this.hud, this.title, this.ending, this.book, this.pause);
  }

  ready(saved: boolean) {
    this.beginButton.disabled = false;
    this.beginButton.textContent = saved ? 'Continue' : 'Begin';
  }

  begin() {
    this.title.hidden = true;
    this.title.inert = true;
    delete this.hud.dataset.off;
  }

  get open() {
    return this.book.open || this.pause.open;
  }

  private buildPause() {
    const s = this.settings;
    this.pause.setAttribute('aria-labelledby', 'pause-title');
    this.pause.innerHTML = `<h1 id="pause-title">A short rest</h1>
      <label>Music <input name="music" type="range" min="0" max="1" step="0.05" value="${s.music}"></label>
      <label>The valley <input name="world" type="range" min="0" max="1" step="0.05" value="${s.world}"></label>
      <label>Look speed <input name="look" type="range" min="0.2" max="2.5" step="0.05" value="${s.look}"></label>
      <label>Look upside down <input name="invert" type="checkbox" ${s.invert ? 'checked' : ''}></label>
      <label>Picture <select name="quality">${['auto', 'low', 'medium', 'high'].map((q) => `<option ${q === s.quality ? 'selected' : ''}>${q}</option>`).join('')}</select></label>
      <menu><button data-do="back" autofocus>Back to the valley</button><button data-do="home">Doze off, and wake up at home</button></menu>
      <p><kbd>W A S D</kbd> walk, <kbd>Shift</kbd> hurry, <kbd>Space</kbd> jump, and again in the air to glide. <kbd>E</kbd> uses things, a click casts, the wheel or number keys choose a spell, <kbd>Tab</kbd> opens the book. He saves his place whenever he sleeps, gathers or brews.</p>`;
    this.pause.addEventListener('input', () => {
      const v = (n: string) => this.pause.querySelector<HTMLInputElement>(`[name=${n}]`)!;
      Object.assign(s, { music: +v('music').value, world: +v('world').value, look: +v('look').value, invert: v('invert').checked, quality: v('quality').value });
      this.on.settings(s);
    });
    this.pause.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).dataset.do;
      if (!what) return;
      this.pause.close();
      if (what === 'home') this.on.home();
    });
  }

  showPause() {
    if (this.open) return;
    this.pause.showModal();
    this.on.busy(true);
  }

  showBook(atCauldron: boolean) {
    if (this.open) return;
    this.atCauldron = atCauldron;
    this.picked = [];
    this.made = '';
    this.drawBook();
    this.book.showModal();
    this.on.page();
    this.on.busy(true);
  }

  private drawBook() {
    const g = this.game;
    const left = el('div', 'leaf');
    const right = el('div', 'leaf');
    left.append(el('h1', '', this.atCauldron ? 'The cauldron' : 'My satchel'));
    if (this.atCauldron) left.append(el('p', 'hint', 'Any two different things will make a spell. Each brew is good for three casts.'));
    const shelf = el('div', 'shelf');
    for (const m of MATERIALS) {
      const b = el(this.atCauldron ? 'button' : 'div', 'thing', `<span class="orb" style="--c:${css(MATERIAL_COLOR[m])}"></span><span>${MATERIAL[m].name}<small>${MATERIAL[m].where}</small></span><span>${g.bag[m] || 'none'}</span>`);
      if (b instanceof HTMLButtonElement) {
        const on = this.picked.includes(m);
        b.dataset.pick = m;
        b.ariaPressed = String(on);
        b.disabled = !on && (g.bag[m] < 1 || this.picked.length > 1);
        b.onclick = () => {
          this.picked = on ? this.picked.filter((x) => x !== m) : [...this.picked, m];
          this.made = '';
          this.redraw(`[data-pick=${m}]`);
        };
      }
      shelf.append(b);
    }
    left.append(shelf);
    if (this.atCauldron) {
      const pot = el('div', 'pot');
      const pair = [0, 1].map((i) => (this.picked[i] ? `<span class="orb" style="--c:${css(MATERIAL_COLOR[this.picked[i]])}"></span>` : '<span class="orb empty"></span>'));
      const row = el('div', 'pair', pair.join(' + '));
      const stir = el('button', 'stir', 'Stir');
      stir.disabled = this.picked.length < 2;
      stir.onclick = () => {
        const [a, b] = this.picked;
        const got = g.brew(a, b);
        if (!got) return;
        const s = spell(got.spell);
        this.made = `<strong>${s.name}</strong>${got.fresh ? `${s.does} <em>${BREW_NOTES[s.id]}</em>` : 'Three more casts.'}`;
        this.picked = g.bag[a] && g.bag[b] ? [a, b] : [];
        this.redraw('.stir');
      };
      const made = el('div', 'made', this.made || '<span class="hint">&nbsp;</span>');
      made.setAttribute('role', 'status');
      row.append(stir);
      pot.append(row, made);
      left.append(pot);
    } else {
      left.append(el('h2', '', 'Spells I know'));
    }
    const spells = el('div', 'spells');
    for (const s of SPELLS.filter((q) => g.known.has(q.id))) {
      spells.append(el('div', 'spell', `${s.of.map((m) => `<span class="orb" style="--c:${css(MATERIAL_COLOR[m])}"></span>`).join('')}<span>${s.name}<small>${s.does}</small></span><span>${g.spells[s.id] || 0}</span>`));
    }
    const untried = SPELLS.length - g.known.size;
    if (untried) spells.append(el('p', 'hint', g.known.size ? `And ${untried} more pairs I have not tried.` : 'None yet. Ten pairs to try.'));
    const journal = el('div');
    journal.append(el('h2', '', 'Journal'));
    if (!g.seen.size) journal.append(el('p', 'hint', 'Nothing yet. On a clear morning there are pale lights standing up out of the forest, eight of them. I should like to know what they are.'));
    for (const id of g.seen) {
      const p = place(id);
      const done = g.shards.has(id);
      const n = el('div', 'note', `<h3>${p.name}</h3><p>${done ? 'I have its moonstone.' : p.note}</p>`);
      if (done) n.dataset.done = '';
      journal.append(n);
    }
    if (g.shards.size) journal.append(el('p', 'hint', g.shards.size < PLACES.length ? `${g.shards.size} of 8 moonstones. With each one the moon is a little rounder, and in the night the tower grows.` : 'All eight. The moon is whole. I should go up to the roof tonight.'));
    if (this.atCauldron) {
      right.append(el('h2', '', 'Spells I know'), spells);
    } else {
      left.append(spells);
      right.append(journal);
    }
    const close = el('button', 'close', 'close the book');
    close.onclick = () => this.book.close();
    close.autofocus = true;
    this.book.replaceChildren(left, right, close);
  }

  private redraw(focus: string) {
    const scroll = [...this.book.querySelectorAll('.leaf')].map((l) => l.scrollTop);
    this.drawBook();
    this.book.querySelectorAll('.leaf').forEach((l, i) => { l.scrollTop = scroll[i]; });
    this.book.querySelector<HTMLElement>(focus)?.focus();
  }

  say(text: string, seconds = 4 + text.length * 0.045) {
    if (this.lines.some((l) => l.text === text)) return;
    this.lines.push({ text, seconds, since: this.clock });
  }

  chapter(big: string, small: string) {
    this.card.innerHTML = `<strong>${big}</strong><span>${small}</span>`;
    this.card.dataset.on = '';
    this.cardLeft = 5.2;
  }

  morning() {
    const w = this.game.weather;
    this.chapter(`Day ${this.game.day}`, WEATHER(w));
  }

  showEnding() {
    this.lines.length = 0;
    this.hud.dataset.off = '';
    this.ending.dataset.on = '';
    this.ending.querySelector('button')!.focus();
  }

  prompt(p: Prompt | null, hint: string) {
    const text = p ? `<kbd>E</kbd>&ensp;${p.do === 'pick' ? `${p.text} ${MATERIAL[p.item.kind].name}` : p.text}` : hint;
    if (text) {
      if (this.promptBox.innerHTML !== text) this.promptBox.innerHTML = text;
      this.promptBox.dataset.on = '';
    } else delete this.promptBox.dataset.on;
  }

  doze(k: number) {
    if (k > 0) this.dozeRing.dataset.on = '';
    else delete this.dozeRing.dataset.on;
    this.dozeRing.querySelector('circle')!.setAttribute('stroke-dasharray', `${k} 1`);
  }

  frame(dt: number, o: { firstPerson: boolean; keys: boolean }) {
    const g = this.game;
    this.dot.style.opacity = o.firstPerson ? '1' : '0';
    this.keys.style.opacity = o.keys ? '' : '0';
    this.clock += dt;
    // He walks on while he talks, so a remark that waited too long is no longer about anything here.
    while (this.lines.length && this.clock - this.lines[0].since > 11) this.lines.shift();
    this.cardLeft -= dt;
    if (this.cardLeft < 0) delete this.card.dataset.on;
    if (this.sayLeft > 0) {
      this.sayLeft -= dt;
      if (this.sayLeft <= 1) delete this.sayBox.dataset.on;
    } else if (this.lines.length) {
      const l = this.lines.shift()!;
      this.sayBox.textContent = l.text;
      this.sayBox.dataset.on = '';
      this.sayLeft = l.seconds + 1;
    }
    const ready = g.ready;
    const key = ready.map((s) => `${s}${g.spells[s]}`).join() + g.chosen;
    if (key !== this.beltKey) {
      this.beltKey = key;
      this.belt.innerHTML = ready.map((id) => `<div style="--c:${css(SPELL_COLOR[id])}" ${id === g.chosen ? 'data-on' : ''}><b>${g.spells[id]}</b><i>${spell(id).name}</i></div>`).join('');
    }
    const h = Math.floor(g.hour);
    const when = h < 5 ? 'Small hours' : h < 8 ? 'Early' : h < 11 ? 'Morning' : h < 14 ? 'Midday' : h < 17 ? 'Afternoon' : h < 20 ? 'Evening' : 'Night';
    const skyKey = `${when}${g.shards.size}${g.day}`;
    if (skyKey !== this.skyKey) {
      this.skyKey = skyKey;
      this.sky.innerHTML = `<span>${when}, day ${g.day}</span>${moon(g.shards.size / PLACES.length)}`;
    }
  }

  /** Puts into words what just happened, where it needs words. */
  event(e: GameEvent) {
    const g = this.game;
    if (e.kind === 'found') this.say(FOUND[e.place]);
    else if (e.kind === 'shard') {
      this.chapter('A moonstone', e.count < PLACES.length ? `${e.count} of 8. The moon is a little rounder.` : 'That is all of them.');
      if (e.count === 1) this.say('The moon does look rounder. I wonder what it does to towers.');
      if (e.count === PLACES.length) this.say('Home, then. And up to the roof, once it is dark.');
    } else if (e.kind === 'land' && e.glided && e.far > 40) {
      if (e.far >= g.best) this.say(`${Math.round(e.far)} metres. Farther than ever.`);
    } else if (e.kind === 'splash') this.say('I do not swim.');
    else if (e.kind === 'light') this.say(e.left ? `${e.left === 2 ? 'Two' : 'One'} more to light.` : 'All three. Oh, look.');
    else if (e.kind === 'fizzle') this.say(g.ready.length ? 'Not here.' : 'I have nothing brewed.', 2);
    else if (e.kind === 'font') this.say('It is raining in the desert. Everything is remembering how to be green.');
    else if (e.kind === 'melt') this.say('It is letting go.');
    else if (e.kind === 'thorns') this.say('How kind. Thank you.');
    else if (e.kind === 'bonk') this.say('Tree.', 1.6);
  }
}

/** The moon with a share of it lit, as in the sky. */
function moon(full: number) {
  const k = Math.cos(full * Math.PI) * 18;
  return `<svg class="moon" viewBox="-20 -20 40 40" role="img" aria-label="${Math.round(full * 8)} of 8 moonstones"><circle r="18" fill="#ffffff1c" stroke="#ffffff55"/>${full > 0 ? `<path d="M0-18A18 18 0 0 1 0 18A${Math.abs(k).toFixed(2)} 18 0 0 ${k > 0 ? 0 : 1} 0-18Z" fill="#f6efd8"/>` : ''}</svg>`;
}
