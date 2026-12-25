import '../ui/style.css';
import { GEAR, GIFT, GEARS, MATERIALS, WANDS, affords, type Cost } from '../game/craft';
import type { Game, GameEvent, Prompt, Wand } from '../game/game';
import { RUNES, TARGETS, read, type Rune, type Target } from '../game/runes';
import { MATERIAL_COLOR } from '../render/items';
import { RUNE_COLOR } from '../render/runes';
import { icon } from './icons';

const css = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(' ')})`;
const name = (s: string) => s[0].toUpperCase() + s.slice(1);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (html) e.innerHTML = html;
  return e;
}

const orb = (m: (typeof MATERIALS)[number], n: number, short = false) =>
  `<span class="orb" ${short ? 'data-short' : ''} style="--c:${css(MATERIAL_COLOR[m])}" title="${name(m)}" aria-label="${n} ${m}">${n}</span>`;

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
  giveUp(): void;
  /** Something at the bench may have made a sound. */
  made(): void;
}

export class Ui {
  private readonly hud = el('div', 'hud');
  private readonly dot = el('div', 'dot');
  private readonly promptBox = el('div', 'prompt');
  private readonly card = el('div', 'card');
  private readonly belt = el('div', 'belt');
  private readonly haul = el('div', 'haul');
  private readonly sun = el('div', 'sun', '<svg viewBox="0 0 100 34" role="img" aria-label="Time of day"><path d="M6 30a46 46 0 0 1 88 0" fill="none" stroke="#fff5"/><circle r="4.5" fill="#ffe9b8"/></svg>');
  private readonly keys = el('div', 'keys');
  private readonly title = el('div', 'title');
  private readonly bench = el('dialog', 'bench');
  private readonly pause = el('dialog', 'pause');
  private readonly beginButton = el('button', '', '…');
  private cardLeft = 0;
  private beltKey = '';
  private haulKey = '';
  private slot: { wand: number; at: number } = { wand: 0, at: 0 };

  constructor(root: HTMLElement, private readonly game: Game, private readonly on: Handlers, private readonly settings: Settings, saved: boolean) {
    this.card.setAttribute('role', 'status');
    this.hud.append(this.dot, this.promptBox, this.card, this.belt, this.haul, this.sun, this.keys);
    this.hud.dataset.off = '';
    this.keys.innerHTML = [['W A S D', 'move'], ['Shift', 'run'], ['Space', 'jump'], ['Space', 'again, to glide'], ['E', 'use'], ['Click', 'cast'], ['Q', 'switch wand']].map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join('');
    this.title.innerHTML = '<h1>Bunny Wizard Game</h1>';
    this.beginButton.disabled = true;
    this.beginButton.onclick = () => this.on.start(false);
    this.title.append(this.beginButton);
    if (saved) {
      const fresh = el('button', 'small', 'New game');
      // A second press is needed, since this forgets the old one.
      fresh.onclick = () => (fresh.dataset.sure ? this.on.start(true) : ((fresh.dataset.sure = '1'), (fresh.textContent = 'Erase and start over?')));
      this.title.append(fresh);
    }
    this.buildPause();
    this.bench.setAttribute('aria-label', 'Workbench');
    this.bench.addEventListener('click', (e) => this.work((e.target as HTMLElement).closest('button')));
    this.bench.addEventListener('keydown', (e) => { if (e.code === 'KeyE') { e.stopPropagation(); this.bench.close(); } });
    for (const d of [this.bench, this.pause]) d.addEventListener('close', () => this.on.busy(false));
    root.append(this.hud, this.title, this.bench, this.pause);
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
    return this.bench.open || this.pause.open;
  }

  private buildPause() {
    const s = this.settings;
    this.pause.setAttribute('aria-label', 'Paused');
    this.pause.innerHTML = `
      <label>Music <input name="music" type="range" min="0" max="1" step="0.05" value="${s.music}"></label>
      <label>Sounds <input name="world" type="range" min="0" max="1" step="0.05" value="${s.world}"></label>
      <label>Look speed <input name="look" type="range" min="0.2" max="2.5" step="0.05" value="${s.look}"></label>
      <label>Invert look <input name="invert" type="checkbox" ${s.invert ? 'checked' : ''}></label>
      <label>Graphics <select name="quality">${['auto', 'low', 'medium', 'high'].map((q) => `<option ${q === s.quality ? 'selected' : ''}>${q}</option>`).join('')}</select></label>
      <menu><button data-do="back" autofocus>Resume</button><button data-do="up">Give up the day</button></menu>`;
    this.pause.addEventListener('input', () => {
      const v = (n: string) => this.pause.querySelector<HTMLInputElement>(`[name=${n}]`)!;
      Object.assign(s, { music: +v('music').value, world: +v('world').value, look: +v('look').value, invert: v('invert').checked, quality: v('quality').value });
      this.on.settings(s);
    });
    this.pause.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).dataset.do;
      if (!what) return;
      this.pause.close();
      if (what === 'up') this.on.giveUp();
    });
  }

  showPause() {
    if (this.open) return;
    this.pause.showModal();
    this.on.busy(true);
  }

  // ---- The bench ------------------------------------------------------------------------------

  showBench() {
    if (this.open) return;
    this.slot = { wand: this.game.wand?.id ?? this.game.wands[0].id, at: 0 };
    this.drawBench();
    this.bench.showModal();
    this.on.busy(true);
  }

  private cost(c: Cost) {
    return MATERIALS.filter((m) => c[m]).map((m) => `<span class="need" ${this.game.store[m] < c[m]! ? 'data-short' : ''}>${orb(m, c[m]!, this.game.store[m] < c[m]!)}</span>`).join('');
  }

  private drawBench() {
    const g = this.game;
    const glyph = (r: Rune | null) => (r ? `<i style="--c:${css(RUNE_COLOR[r])}">${icon(r)}</i>` : '');
    const wand = (w: Wand) => `<div class="wand" ${g.held.includes(w.id) ? 'data-held' : ''}><span class="target" aria-label="${name(w.target)}">${icon(w.target)}</span>${w.slots.map((r, i) => `<button class="slot" data-wand="${w.id}" data-at="${i}" aria-pressed="${this.slot.wand === w.id && this.slot.at === i}" aria-label="Slot ${i + 1}, ${r ?? 'empty'}">${glyph(r)}</button>`).join('')}<button class="stow" data-stow="${w.id}">${g.held.includes(w.id) ? 'Put away' : 'Carry'}</button></div>`;
    const rune = (r: Rune) => `<button class="rune" data-set="${r}">${glyph(r)}<b>${name(r)}</b></button>`;
    const chosen = g.wands.find((w) => w.id === this.slot.wand);
    const target = (t: Target) => `<button class="rune" data-target="${t}" aria-pressed="${chosen?.target === t}"><i>${icon(t)}</i><b>${name(t)}</b></button>`;
    const make = (what: string, id: string, cost: Cost | undefined, level: string) =>
      `<button class="make" data-make="${id}" ${cost && affords(g.store, cost) ? '' : 'disabled'}><b>${what}</b><small>${level}</small><span class="cost">${cost ? this.cost(cost) : ''}</span></button>`;
    const held = g.held.map((id) => g.wands.find((w) => w.id === id)!);
    const rack = g.wands.filter((w) => !g.held.includes(w.id));
    this.bench.innerHTML = `
      <div class="store">${MATERIALS.map((m) => orb(m, g.store[m])).join('')}</div>
      <section><h2>Carried ${held.length}/${g.carries}</h2>${held.map(wand).join('')}${rack.length ? `<h2>Rack</h2>${rack.map(wand).join('')}` : ''}</section>
      <section class="runes"><div>${TARGETS.map(target).join('')}</div>${RUNES.map(rune).join('')}</section>
      <section class="makes">${WANDS.map((w, i) => make('Wand', `wand:${i}`, w.cost, '●'.repeat(w.slots))).join('')}${GEARS.map((k) => make(name(k), `gear:${k}`, GEAR[k][g.gear[k]], GEAR[k].map((_, i) => (i < g.gear[k] ? '●' : '○')).join(''))).join('')}</section>
      <button class="close" autofocus>Done</button>`;
  }

  private work(b: HTMLButtonElement | null) {
    if (!b) return;
    const g = this.game;
    const d = b.dataset;
    if (b.className === 'close') return this.bench.close();
    const wand = g.wands.find((w) => w.id === this.slot.wand);
    if (d.at) {
      const same = this.slot.wand === +d.wand! && this.slot.at === +d.at;
      this.slot = { wand: +d.wand!, at: +d.at };
      // Pressing the chosen slot a second time empties it.
      if (same) g.setRune(g.wands.find((w) => w.id === +d.wand!)!, +d.at, null);
    } else if (d.stow) g.stow(g.wands.find((w) => w.id === +d.stow!)!);
    else if (d.set && wand) {
      g.setRune(wand, this.slot.at, d.set as Rune);
      this.slot.at = (this.slot.at + 1) % wand.slots.length;
    } else if (d.target && wand) g.setTarget(wand, d.target as Target);
    else if (d.make) {
      const [what, id] = d.make.split(':');
      if (what === 'wand') g.craftWand(+id);
      else g.craftGear(id as (typeof GEARS)[number]);
    }
    this.on.made();
    const key = Object.entries(d).find(([k]) => ['stow', 'set', 'target', 'make'].includes(k));
    const scroll = this.bench.scrollTop;
    this.drawBench();
    this.bench.scrollTop = scroll;
    const again = key ? this.bench.querySelector<HTMLElement>(`[data-${key[0]}="${key[1]}"]`) : this.bench.querySelector<HTMLElement>('[aria-pressed=true]');
    again?.focus();
  }

  // ---- While playing --------------------------------------------------------------------------

  show(html: string, seconds = 2.6) {
    this.card.innerHTML = html;
    this.card.dataset.on = '';
    this.cardLeft = seconds;
  }

  prompt(p: Prompt | null, hint: string) {
    const word = p && (p.do === 'pick' ? name(p.item.kind) : name(p.do));
    const text = word ? `<kbd>E</kbd>&ensp;${word}` : hint;
    if (text) {
      if (this.promptBox.innerHTML !== text) this.promptBox.innerHTML = text;
      this.promptBox.dataset.on = '';
    } else delete this.promptBox.dataset.on;
  }

  frame(dt: number, o: { firstPerson: boolean; keys: boolean; aimed: boolean }) {
    const g = this.game;
    this.dot.style.opacity = o.firstPerson ? '1' : '0';
    this.dot.toggleAttribute('data-on', o.aimed);
    this.keys.style.opacity = o.keys ? '' : '0';
    this.cardLeft -= dt;
    if (this.cardLeft < 0) delete this.card.dataset.on;

    const held = g.held.map((id) => g.wands.find((w) => w.id === id)!);
    const key = held.map((w) => `${w.id}${w.target}${w.slots}${w.at}${Math.floor(w.charge)}`).join() + g.holding;
    if (key !== this.beltKey) {
      this.beltKey = key;
      this.belt.innerHTML = held.map((w, i) => {
        const steps = read(w.slots).map((step, k) => `<span ${k === w.at && read(w.slots).length > 1 ? 'data-next' : ''}>${step.flatMap(([r, n]) => Array.from({ length: n }, () => `<i style="--c:${css(RUNE_COLOR[r])}">${icon(r)}</i>`)).join('')}</span>`).join('<u></u>');
        const pips = Array.from({ length: WANDS[w.size].casts }, (_, k) => `<s ${k < Math.floor(w.charge) ? 'data-on' : ''}></s>`).join('');
        return `<div ${i === g.holding ? 'data-on' : ''}><span class="glyphs"><i class="target">${icon(w.target)}</i>${steps}</span><span class="pips">${pips}</span></div>`;
      }).join('');
    }
    const haul = MATERIALS.map((m) => g.haul[m]).join();
    if (haul !== this.haulKey) {
      this.haulKey = haul;
      this.haul.innerHTML = MATERIALS.filter((m) => g.haul[m]).map((m) => orb(m, g.haul[m])).join('');
    }
    const a = Math.PI * (1 - (g.hour - 6) / 18);
    const c = this.sun.querySelector('circle')!;
    c.setAttribute('cx', (50 + Math.cos(a) * 44).toFixed(1));
    c.setAttribute('cy', (31 - Math.sin(a) * 27).toFixed(1));
    this.sun.toggleAttribute('data-late', g.hour > 21);
  }

  event(e: GameEvent) {
    if (e.kind === 'gift') this.show(MATERIALS.filter((m) => GIFT[m]).map((m) => orb(m, GIFT[m]!)).join(''), 4);
    else if (e.kind === 'land' && e.glided && e.far > 40) this.show(`<strong>${Math.round(e.far)} m</strong>`);
    else if (e.kind === 'loot') this.show(MATERIALS.filter((m) => e.trial.loot[m]).map((m) => orb(m, e.trial.loot[m]!)).join(''), 1.8);
    else if (e.kind === 'wake') this.show(`<strong>Day ${this.game.day}</strong>`, 3.4);
  }
}
