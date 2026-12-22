import type { Biome } from '../core/types';

export interface HudToggle {
  label: string;
  get(): boolean;
  set(on: boolean): void;
}

export interface HudCycle {
  label: string;
  values: readonly number[];
  get(): number;
  set(v: number): void;
  /** Button text for a value; defaults to the number. */
  format?(v: number): string;
}

export interface HudOptions {
  maps: { id: Biome['id']; name: string }[];
  currentMap(): Biome['id'];
  onMap(id: Biome['id']): void;
  /** Starts the N-stage rally; drawn as a tab beside the map tabs. */
  onRally?(): void;
  /** True while a rally runs, so its tab reads as pressed and the map tabs do not. */
  isRally?(): boolean;
  onFullscreen?: () => void;
  onBench(): void;
  toggles: HudToggle[];
  cycles: HudCycle[];
  /** The SOUND ON/OFF tab in the MAP menu; true = audible. */
  sound: { get(): boolean; set(on: boolean): void };
}

export interface Hud {
  setStats(html: string): void;
  setTitle(name: string, sub: string): void;
  /** Fade the map caption out of the way while a run is live. */
  setTitleVisible(visible: boolean): void;
  showModal(text: string): void;
  refresh(): void;
  /** Collapse the map/FULL/DEBUG tabs into one MAP tab while a run is live. */
  setRacing(racing: boolean): void;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function createHud(root: HTMLElement, opts: HudOptions): Hud {
  const stats = document.createElement('div');
  stats.className = 'hud-stats';
  stats.setAttribute('role', 'button');
  stats.setAttribute('tabindex', '0');
  stats.setAttribute('aria-expanded', 'false');
  // Compact screens collapse the readout to one line; tapping swaps in the full block.
  const compactStats = document.createElement('span');
  compactStats.className = 'hud-stats-compact';
  const fullStats = document.createElement('pre');
  fullStats.className = 'hud-stats-full';
  stats.append(compactStats, fullStats);
  const toggleStats = (): void => {
    const open = stats.getAttribute('aria-expanded') !== 'true';
    stats.setAttribute('aria-expanded', String(open));
  };
  stats.addEventListener('click', toggleStats);
  stats.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleStats();
    }
  });

  const bar = document.createElement('div');
  bar.className = 'hud-bar';
  const panel = document.createElement('div');
  panel.className = 'hud-panel hud-hidden';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Debug');
  const title = document.createElement('div');
  title.className = 'hud-title';
  const modal = document.createElement('div');
  modal.className = 'hud-modal hud-hidden';
  const modalBody = document.createElement('div');
  modal.append(modalBody);
  modal.addEventListener('click', () => modal.classList.add('hud-hidden'));

  // While a run is live the map tabs, FULL and DEBUG fold into this one menu.
  const mapMenu = document.createElement('div');
  mapMenu.className = 'hud-panel hud-menu hud-hidden';
  mapMenu.id = 'hud-map-menu';
  mapMenu.setAttribute('role', 'group');
  mapMenu.setAttribute('aria-label', 'Map and display');

  const closeMenu = (): void => {
    mapMenu.classList.add('hud-hidden');
    mapToggle.setAttribute('aria-expanded', 'false');
  };

  const refreshers: (() => void)[] = [];

  // Sound belongs to the run menu, so it is a tab of the folded MAP menu rather than a
  // fourth thing competing with the map tabs in the top bar.
  const soundTab = button('', () => {
    opts.sound.set(!opts.sound.get());
    refresh();
  });
  refreshers.push(() => {
    soundTab.textContent = opts.sound.get() ? 'Sound On' : 'Sound Off';
    soundTab.setAttribute('aria-pressed', String(opts.sound.get()));
  });

  const mapButtons = opts.maps.map((m) => {
    const b = button(m.name, () => {
      opts.onMap(m.id);
      closeMenu();
    });
    // A rally runs a stage order, not one chosen map, so no map tab is pressed then.
    refreshers.push(() =>
      b.setAttribute('aria-pressed', String(opts.currentMap() === m.id && opts.isRally?.() !== true)),
    );
    return b;
  });
  // The rally is a second way to play the maps, so its tab sits with them rather than
  // among the debug tabs.
  const rallyButton = opts.onRally
    ? button('Rally', () => {
        opts.onRally?.();
        closeMenu();
      })
    : undefined;
  if (rallyButton) {
    refreshers.push(() =>
      rallyButton.setAttribute('aria-pressed', String(opts.isRally?.() === true)),
    );
  }
  const mapTabs: HTMLElement[] = rallyButton ? [...mapButtons, rallyButton] : [...mapButtons];

  const extras: HTMLElement[] = [];
  for (const t of opts.toggles) {
    const b = button(t.label, () => {
      t.set(!t.get());
      refresh();
    });
    refreshers.push(() => b.setAttribute('aria-pressed', String(t.get())));
    extras.push(b);
  }
  for (const c of opts.cycles) {
    const b = button('', () => {
      const i = c.values.indexOf(c.get());
      c.set(c.values[(i + 1) % c.values.length]);
      refresh();
    });
    refreshers.push(() => (b.textContent = `${c.label} ${c.format ? c.format(c.get()) : c.get()}`));
    extras.push(b);
  }
  extras.push(button('Bench', opts.onBench));

  const gear = button('Debug', () => {
    setPanel(panel.classList.contains('hud-hidden'));
  });
  gear.setAttribute('aria-pressed', 'false');

  const mapToggle = button('Map', () => {
    if (mapMenu.classList.contains('hud-hidden')) {
      mapMenu.classList.remove('hud-hidden');
      mapToggle.setAttribute('aria-expanded', 'true');
    } else {
      closeMenu();
      setPanel(false);
    }
  });
  mapToggle.className = 'hud-map-toggle';
  mapToggle.setAttribute('aria-expanded', 'false');
  mapToggle.setAttribute('aria-controls', 'hud-map-menu');

  const fullButton = opts.onFullscreen ? button('Full', opts.onFullscreen) : undefined;

  function setPanel(open: boolean): void {
    panel.classList.toggle('hud-hidden', !open);
    // The stats readout is dev chrome too: it only shows alongside the Debug panel.
    stats.classList.toggle('hud-hidden', !open);
    gear.setAttribute('aria-pressed', String(open));
  }

  panel.append(...extras);
  bar.append(...mapTabs);
  if (fullButton) bar.append(fullButton);
  // The panel is a child of the bar so it always starts below however many buttons
  // that bar actually has (Full is hidden on iPhone, and the map tabs wrap when narrow).
  bar.append(gear, panel);
  root.append(stats, bar, title, modal);

  const devTabs: HTMLElement[] = [...mapTabs, ...(fullButton ? [fullButton] : []), gear, panel];
  let racing = false;

  function setRacing(on: boolean): void {
    if (on === racing) return;
    racing = on;
    bar.classList.toggle('hud-racing', on);
    if (on) {
      mapMenu.append(...devTabs, soundTab);
      bar.prepend(mapToggle);
      mapToggle.after(mapMenu);
      closeMenu();
      setPanel(false);
    } else {
      bar.prepend(...devTabs);
      mapMenu.remove();
      mapToggle.remove();
    }
  }
  setPanel(false);

  function refresh(): void {
    refreshers.forEach((r) => r());
  }
  refresh();

  const api: Hud = {
    setStats(html) {
      fullStats.innerHTML = html;
      const fps = /<b>([\d.]+)<\/b>\s*fps/.exec(html)?.[1];
      const headroom = /→\s*(\d+)\s*fps headroom/.exec(html)?.[1];
      const print = /print ×(\d+) · dot ([\d.]+) css px/.exec(html);
      const printNote = print ? ` · ×${print[1]} ${print[2]}px` : '';
      compactStats.textContent = fps
        ? `${fps} fps · ${headroom ?? '--'} headroom${printNote}`
        : html.split('\n')[0]!.replace(/<[^>]+>/g, '');
    },
    setTitle(name, sub) {
      title.innerHTML = `${name}<small>${sub}</small>`;
    },
    setTitleVisible(visible) {
      title.classList.toggle('hud-title-hidden', !visible);
    },
    showModal(text) {
      modalBody.textContent = text;
      modal.classList.remove('hud-hidden');
    },
    refresh,
    setRacing,
  };

  // main.ts assembles __rally after the HUD exists, so bind on the next frame instead of
  // requiring an edit there. A few retries cover a slower startup order.
  if (typeof window !== 'undefined' && typeof requestAnimationFrame === 'function') {
    let tries = 0;
    const bind = (): void => {
      const rally = (window as Window & { __rally?: { hud?: Hud } }).__rally;
      if (rally) {
        rally.hud ??= api;
        return;
      }
      if (++tries < 30) requestAnimationFrame(bind);
    };
    requestAnimationFrame(bind);
  }
  return api;
}
