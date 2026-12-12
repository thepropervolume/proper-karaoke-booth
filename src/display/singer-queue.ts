import type { SingerQueueDisplayState, SingerQueuePerson, SingerQueueTurn, SingerQueueUpcoming } from '../shared/singer-queue-display';
import { appearanceFontStack } from '../domain/appearance-font';
import { liveQueueQrSvg } from '../domain/live-queue-qr';
import { createSingerDisplayBranding } from './branding';

type QueueContent = SingerQueueDisplayState['content'];
type Direction = -1 | 1;
const PAGE_INTERVAL_MS = 15_000;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function nameClass(name: string): string {
  if (name.length > 72) return 'sq-name sq-very-long-name sq-extra-long-name';
  return name.length > 48 ? 'sq-name sq-very-long-name' : name.length > 26 ? 'sq-name sq-long-name' : 'sq-name';
}

function personCard(person: SingerQueuePerson, view: SingerQueueDisplayState, compact: boolean): HTMLElement {
  const card = element('div', 'sq-person');
  card.append(element('p', nameClass(person.name), person.name));
  const totals = element('div', 'sq-totals');
  if (view.showPoints && person.points !== undefined) {
    totals.append(element('span', 'sq-total', `${person.points.toLocaleString()} ${compact ? 'pts' : 'points'}`));
  }
  if (view.showSongsSung && person.songsSung !== undefined) {
    const songs = compact ? 'sung' : person.songsSung === 1 ? 'song sung' : 'songs sung';
    totals.append(element('span', 'sq-total', `${person.songsSung.toLocaleString()} ${songs}`));
  }
  if (totals.childElementCount) card.append(totals);
  return card;
}

function appendTurn(parent: HTMLElement, turn: SingerQueueTurn, view: SingerQueueDisplayState, compact = false): HTMLDivElement | undefined {
  if (turn.singers.length > 2) {
    const group = element('div', 'sq-team');
    for (const person of turn.singers) group.append(personCard(person, view, true));
    parent.append(group);
  } else {
    for (const person of turn.singers) parent.append(personCard(person, view, compact));
  }
  if (!turn.singers.length) parent.append(element('p', 'sq-name', 'Singer to be announced'));
  const song = turn.title ? element('div', 'sq-song', turn.title) : undefined;
  if (compact) {
    if (song) parent.append(song);
  } else if (song || turn.artist) {
    const recording = element('div', 'sq-recording');
    if (song) recording.append(song);
    if (turn.artist) recording.append(element('div', 'sq-artist', turn.artist));
    parent.append(recording);
  }
  return song;
}

function rotationRow(turn: SingerQueueUpcoming, view: SingerQueueDisplayState): HTMLLIElement {
  const row = element('li', 'sq-rotation-row');
  row.value = turn.position;
  const position = element('div', 'sq-position', String(turn.position));
  position.setAttribute('aria-hidden', 'true');
  const content = element('div', 'sq-turn');
  const song = appendTurn(content, turn, view, true);
  if (turn.status === 'preparing' || turn.status === 'waiting') {
    const detail = element('div', 'sq-turn-detail');
    if (song) detail.append(song);
    detail.append(element('span', 'sq-waiting', turn.status === 'preparing' ? 'Preparing' : 'Waiting'));
    content.append(detail);
  }
  row.append(position, content);
  return row;
}

function pageCapacity(view: SingerQueueDisplayState): number {
  const totals = view.showPoints || view.showSongsSung;
  if (view.content === 'all-singers') {
    return view.largeText || (totals && view.roster.some(person => person.name.length > 48)) ? 6 : 12;
  }
  if (view.upcoming.some(turn => turn.singers.length > 1 && turn.singers.some(person => person.name.length > 72))) return 2;
  if (view.upcoming.some(turn => turn.singers.length > 2)) return 2;
  const duets = view.upcoming.some(turn => turn.singers.length > 1);
  const longNames = view.upcoming.some(turn => turn.singers.some(person => person.name.length > 30));
  if (view.largeText || duets && (totals || longNames)) return 4;
  return duets || totals || longNames ? 6 : 8;
}

/** Audience-only surface. Paging and branding never change the show or playback. */
export class SingerQueueBoard {
  private view: SingerQueueDisplayState | undefined;
  private resetKey: number | undefined;
  private readonly pages: Record<QueueContent, number> = { rotation: 0, 'all-singers': 0 };
  private readonly stage = element('section', 'sq-stage');
  private readonly title = element('h1', 'sq-title');
  private readonly status = element('p', 'sq-stage-status');
  private readonly content = element('div', 'sq-content');
  private readonly room = element('aside', 'sq-room');
  private readonly qr = element('img', 'sq-qr');
  private qrKey: string | undefined;
  private readonly branding: ReturnType<typeof createSingerDisplayBranding>;
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly resize: ResizeObserver;
  private cycle: number | undefined;

  constructor(private readonly root: HTMLElement, private readonly intermission = false) {
    root.classList.add('singer-queue');
    const heading = element('div', 'sq-header');
    const brand = element('div', 'sq-brand');
    const name = element('span', 'sq-brand-name');
    const logo = element('img', 'sq-logo');
    logo.alt = '';
    brand.append(logo, name);
    heading.append(brand, this.title, this.status);
    const banner = element('aside', 'sq-banner');
    const bannerText = element('span', 'sq-banner-text');
    banner.setAttribute('aria-label', 'Announcement');
    banner.append(bannerText);
    this.branding = createSingerDisplayBranding({ names: [name], logos: [logo], banner, bannerText });
    this.qr.alt = 'Scan to join the singer queue';
    this.room.append(element('span', 'sq-room-label', 'Join the queue'), this.qr);
    this.stage.append(heading, banner, this.content, this.room);
    root.replaceChildren(this.stage);
    this.resize = new ResizeObserver(this.fit);
    this.resize.observe(root);
    this.motion.addEventListener('change', this.syncCycle);
  }

  update(view: SingerQueueDisplayState | undefined): void {
    this.view = view;
    this.root.hidden = !view;
    if (!view) {
      this.syncCycle();
      return;
    }
    if (this.resetKey !== view.resetKey) {
      this.resetKey = view.resetKey;
      this.pages.rotation = 0;
      this.pages['all-singers'] = 0;
    }
    this.stage.classList.toggle('sq-large', view.largeText);
    const font = appearanceFontStack(view.fontFamily);
    if (font) this.root.style.setProperty('--sq-font', font);
    else this.root.style.removeProperty('--sq-font');
    this.branding.update({
      boothName: view.boothName,
      bannerEnabled: Boolean(view.banner),
      bannerText: view.banner?.text ?? '',
      bannerPosition: view.banner?.position ?? 'bottom',
      bannerExpiresAt: view.banner?.expiresAt ?? '',
    }, view.logo);
    this.updateQr(view);
    this.renderPage();
    this.fit();
    this.syncCycle();
  }

  changePage(direction: Direction): boolean {
    if (!this.view || this.pageCount(this.view) < 2) return false;
    this.step(direction);
    this.stopCycle();
    this.syncCycle();
    return true;
  }

  dispose(): void {
    this.stopCycle();
    this.resize.disconnect();
    this.motion.removeEventListener('change', this.syncCycle);
    this.branding.dispose();
  }

  private readonly fit = (): void => {
    const scale = Math.min(this.root.clientWidth / 1280, this.root.clientHeight / 720);
    if (scale > 0) this.stage.style.setProperty('--sq-scale', String(scale));
  };

  private updateQr(view: SingerQueueDisplayState): void {
    const key = view.roomQrUrl ? `${view.theme}:${view.roomQrUrl}` : '';
    if (key === this.qrKey) return;
    this.qrKey = key;
    if (view.roomQrUrl) {
      try {
        this.qr.src = liveQueueQrSvg(view.roomQrUrl, view.theme);
        this.room.hidden = false;
        return;
      } catch { /* Unencodable room addresses should not break the presentation. */ }
    }
    this.room.hidden = true;
    this.qr.removeAttribute('src');
  }

  private pageCount(view: SingerQueueDisplayState): number {
    const count = view.content === 'all-singers' ? view.roster.length : view.upcoming.length;
    return Math.max(1, Math.ceil(count / pageCapacity(view)));
  }

  private step(direction: Direction): void {
    const view = this.view;
    if (!view) return;
    const pages = this.pageCount(view);
    this.pages[view.content] = (this.pages[view.content] + direction + pages) % pages;
    this.renderPage();
  }

  private stopCycle(): void {
    if (this.cycle === undefined) return;
    window.clearInterval(this.cycle);
    this.cycle = undefined;
  }

  private readonly syncCycle = (): void => {
    if (!this.view?.autoCycle || this.motion.matches || this.pageCount(this.view) < 2) {
      this.stopCycle();
    } else if (this.cycle === undefined) {
      this.cycle = window.setInterval(() => this.step(1), PAGE_INTERVAL_MS);
    }
  };

  private renderPage(): void {
    const view = this.view;
    if (!view) return;
    const limit = pageCapacity(view);
    const pageCount = this.pageCount(view);
    const page = Math.min(this.pages[view.content], pageCount - 1);
    this.pages[view.content] = page;
    const start = page * limit;
    const pageText = pageCount > 1 ? `Page ${page + 1} of ${pageCount}` : '';
    if (view.content === 'all-singers') {
      this.title.textContent = 'All Singers';
      this.status.textContent = `${view.roster.length} ${view.roster.length === 1 ? 'singer' : 'singers'}`;
      this.content.replaceChildren(this.rosterPage(view, start, limit, pageText));
      return;
    }
    this.title.textContent = 'Singer queue';
    const empty = !view.now && !view.next && view.upcomingCount === 0 && !view.upcoming.length;
    this.status.textContent = empty ? '' : this.intermission ? 'Between songs' :
      view.upcomingCount ? `${view.upcomingCount} upcoming ${view.upcomingCount === 1 ? 'turn' : 'turns'}` : '';
    if (empty) {
      const message = element('section', 'sq-ready');
      message.append(element('h2', 'sq-ready-title', 'Ready for the next singer'));
      message.append(element('p', 'sq-ready-hint', 'Ask the host to join the queue.'));
      this.content.replaceChildren(message);
      return;
    }

    const layout = element('div', 'sq-layout');
    if (view.now || view.next) {
      const spotlights = element('div', 'sq-spotlights');
      if (view.now) spotlights.append(this.nowCard(view.now, view));
      if (view.next) spotlights.append(this.nextCard(view.next, view));
      layout.append(spotlights);
    }
    const visible = view.upcoming.slice(start, start + limit);
    if (visible.length) {
      const list = element('section', 'sq-rotation');
      list.append(this.listHead('Coming up', 'Planned rotation · order may change', pageText));
      const rows = element('ol', 'sq-rows');
      rows.setAttribute('aria-label', 'Upcoming turns');
      rows.style.gridTemplateRows = `repeat(${Math.min(limit / 2, Math.ceil(visible.length / 2))}, minmax(0, 1fr))`;
      rows.append(...visible.map(turn => rotationRow(turn, view)));
      list.append(rows);
      layout.append(list);
    }
    this.content.replaceChildren(layout);
    this.fitSpotlights();
    if (document.fonts.status === 'loading') void document.fonts.ready.then(() => this.fitSpotlights());
  }

  private fitSpotlights(): void {
    if (this.root.hidden) return;
    for (const card of this.content.querySelectorAll<HTMLElement>('.sq-card')) {
      if (card.scrollHeight <= card.clientHeight + 1) continue;
      card.classList.add('sq-condensed-card');
      if (card.scrollHeight > card.clientHeight + 1) card.classList.add('sq-dense-card');
    }
  }

  private listHead(title: string, subtitle: string, page: string): HTMLElement {
    const labels = element('div', 'sq-list-head');
    const left = element('div', 'sq-list-label');
    left.append(element('h2', 'sq-list-title', title), element('p', 'sq-subtitle', subtitle));
    labels.append(left);
    if (page) labels.append(element('p', 'sq-page', page));
    return labels;
  }

  private nowCard(turn: NonNullable<SingerQueueDisplayState['now']>, view: SingerQueueDisplayState): HTMLElement {
    const card = element('section', 'sq-card sq-current');
    card.classList.toggle('sq-duet', turn.singers.length > 1);
    card.append(element('h2', 'sq-card-title', turn.status === 'paused' ? 'Paused' : 'Now singing'));
    appendTurn(card, turn, view);
    return card;
  }

  private nextCard(turn: NonNullable<SingerQueueDisplayState['next']>, view: SingerQueueDisplayState): HTMLElement {
    const ready = turn.status === 'ready';
    const card = element('section', ready ? 'sq-card sq-next' : 'sq-card sq-next sq-not-ready');
    card.classList.toggle('sq-duet', turn.singers.length > 1);
    card.append(element('h2', 'sq-card-title', ready ? 'Next up' : 'Preparing next turn'));
    appendTurn(card, turn, view);
    return card;
  }

  private rosterPage(view: SingerQueueDisplayState, start: number, limit: number, page: string): HTMLElement {
    const list = element('section', 'sq-roster');
    list.append(this.listHead('Show roster', 'Alphabetical', page));
    const visible = view.roster.slice(start, start + limit);
    if (!visible.length) {
      list.append(element('p', 'sq-empty-list', 'No singers yet'));
      return list;
    }
    const rows = element('ul', 'sq-rows');
    const columns = view.largeText ? 2 : 3;
    rows.style.gridTemplateRows = `repeat(${Math.ceil(visible.length / columns)}, minmax(0, 1fr))`;
    rows.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    for (const person of visible) {
      const row = element('li', 'sq-roster-card');
      row.append(personCard(person, view, false));
      rows.append(row);
    }
    list.append(rows);
    return list;
  }
}
