import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type RefObject, type SetStateAction } from 'react';

type Fields = Record<string, unknown>;
type Position = { workspace: number; songs: number; songsLeft: number; home: number; preferences: number };
type Entry<R> = { route: R; fields: Fields; position: Position };
type Direction = -1 | 1;
const limit = 200;
const origin = (): Position => ({ workspace: 0, songs: 0, songsLeft: 0, home: 0, preferences: 0 });
function changed(a: Fields, b: Fields) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => !Object.is(a[key], b[key]));
}

// Query edits in one short typing burst are a single navigation. A replacement,
// clearing, changing a filter or opening a view always starts a fresh entry.
function typingEdit<R extends Fields>(a: Entry<R>, b: Entry<R>) {
  const root = changed(a.route, b.route);
  const nested = changed(a.fields, b.fields);
  const key = root.includes('search') ? 'search' : nested.find(k => k.endsWith('Search'));
  if (!key) return;
  const before = key === 'search' ? a.route.search : a.fields[key];
  const after = key === 'search' ? b.route.search : b.fields[key];
  if (typeof after !== 'string' || !after) return;
  // Typing the first character can also open Library or clear a folder selection.
  // Start a new destination there, then let the remaining keystrokes fill it in.
  const queryOnly = key === 'search' ? root.length === 1 && !nested.length :
    !root.length && nested.every(n => n === key || n === 'preferenceGroups');
  return { key, continues: queryOnly && typeof before === 'string' &&
    (after.startsWith(before) || before.startsWith(after)) };
}

/** In memory for the current show only. Never saves drafts, commands or DOM nodes. */
export class WorkspaceHistory<R extends Fields> {
  private entries: Entry<R>[] = [];
  private cursor = -1;
  private lastTyping?: { key: string; at: number };
  private accountKey?: string;
  get canGoBack() { return this.cursor > 0; }
  get canGoForward() { return this.cursor < this.entries.length - 1; }
  get current() { return this.entries[this.cursor]; }

  // undefined is still loading. An empty key is a confirmed sign-out.
  bindAccount(key: string | undefined) {
    if (key === undefined || key === this.accountKey) return false;
    const switched = this.accountKey !== undefined;
    this.accountKey = key;
    if (!switched) return false;
    this.entries = [];
    this.cursor = -1;
    this.lastTyping = undefined;
    return true;
  }

  record(route: R, fields: Fields, now = performance.now()) {
    const entry = { route, fields, position: origin() };
    if (this.current && !changed(this.current.route, route).length && !changed(this.current.fields, fields).length) return;
    const edit = this.current && typingEdit(this.current, entry);
    const replace = edit?.continues && this.lastTyping?.key === edit.key && now - this.lastTyping.at < 600 && !this.canGoForward;
    this.lastTyping = edit ? { key: edit.key, at: now } : undefined;
    if (replace) this.entries[this.cursor] = entry;
    else {
      this.entries.splice(this.cursor + 1, Infinity, entry);
      if (this.entries.length > limit) this.entries.shift();
      this.cursor = this.entries.length - 1;
    }
  }

  peek(direction: Direction) { return this.entries[this.cursor + direction]; }

  move(direction: Direction) {
    if (!this.peek(direction)) return;
    this.lastTyping = undefined;
    this.cursor += direction;
    return this.current;
  }
}

export function navigationKey(event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'code'>): Direction | undefined {
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (event.code === 'ArrowLeft') return -1;
    if (event.code === 'ArrowRight') return 1;
  }
}

type NavigationContext = {
  fields: Fields;
  update: Dispatch<SetStateAction<Fields>>;
  leavingPreferences: RefObject<(() => boolean) | null>;
  restoring: RefObject<boolean>;
};
export const WorkspaceNavigation = createContext<NavigationContext | null>(null);

/** Only search/filter/selection UI belongs here. Forms and account credentials stay in the dialog. */
export function useNavigationField<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const context = useContext(WorkspaceNavigation);
  const fallback = useState(initial);
  if (!context) return fallback;
  const read = (fields: Fields): T => Object.hasOwn(fields, key) ? fields[key] as T : initial;
  return [read(context.fields), next => context.update(fields => {
    const previous = read(fields);
    const value = typeof next === 'function' ? (next as (old: T) => T)(previous) : next;
    return Object.is(previous, value) ? fields : { ...fields, [key]: value };
  })];
}

export function useWorkspaceHistory<R extends Fields & { settingsOpen: boolean }>(
  showId: string | undefined, route: R, restore: (route: R) => void,
  workspace: RefObject<HTMLElement | null>, songs: RefObject<HTMLElement | null>, blocked: boolean,
  account?: { key: string | undefined; onChange: () => void },
) {
  const history = useMemo(() => new WorkspaceHistory<R>(), [showId]);
  const [fields, update] = useState<Fields>({});
  const [availability, setAvailability] = useState({ back: false, forward: false });
  const leavingPreferences = useRef<(() => boolean) | null>(null);
  const restoring = useRef(false);
  const context = useMemo(() => ({ fields, update, leavingPreferences, restoring }), [fields]);
  const results = () => songs.current ?? workspace.current?.querySelector('.library-results');
  const home = () => workspace.current?.querySelector('.library-home');
  useLayoutEffect(() => {
    if (history.bindAccount(account?.key)) {
      restoring.current = false;
      update({});
      account?.onChange();
      return;
    }
    if (!history.current && Object.keys(fields).length) { update({}); return; }
    const before = history.current;
    if (!restoring.current) history.record(route, fields);
    // Opening an overlay keeps the current scroll even when no scroll event fires.
    if (history.current !== before) {
      const list = results();
      history.current.position = {
        workspace: workspace.current?.scrollTop ?? 0,
        songs: list?.scrollTop ?? 0, songsLeft: list?.scrollLeft ?? 0,
        home: home()?.scrollTop ?? 0,
        preferences: document.querySelector('.settings-groups')?.scrollTop ?? 0,
      };
    }
    if (availability.back !== history.canGoBack || availability.forward !== history.canGoForward)
      setAvailability({ back: history.canGoBack, forward: history.canGoForward });
  });

  useEffect(() => {
    const saveScroll = (event: Event) => {
      if (!history.current || restoring.current) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target === workspace.current) history.current.position.workspace = target.scrollTop;
      if (target === songs.current || target.classList.contains('library-results') && workspace.current?.contains(target)) {
        history.current.position.songs = target.scrollTop;
        history.current.position.songsLeft = target.scrollLeft;
      }
      if (target.classList.contains('library-home')) history.current.position.home = target.scrollTop;
      if (target.classList.contains('settings-groups')) history.current.position.preferences = target.scrollTop;
    };
    document.addEventListener('scroll', saveScroll, true);
    return () => document.removeEventListener('scroll', saveScroll, true);
  }, [history, workspace, songs]);

  function go(direction: Direction) {
    const next = history.peek(direction);
    if (!next || blocked) return;
    if (route.settingsOpen && !next.route.settingsOpen && leavingPreferences.current && !leavingPreferences.current()) return;
    history.move(direction);
    restoring.current = true;
    restore(next.route);
    update(next.fields);
    requestAnimationFrame(() => {
      if (history.current !== next) return;
      workspace.current?.scrollTo(0, next.position.workspace);
      results()?.scrollTo(next.position.songsLeft, next.position.songs);
      home()?.scrollTo(0, next.position.home);
      document.querySelector('.settings-groups')?.scrollTo(0, next.position.preferences);
      restoring.current = false;
    });
  }

  return { context, go, canNavigateBack: !blocked && availability.back, canNavigateForward: !blocked && availability.forward,
    setFields: (patch: Fields) => update(current => ({ ...current, ...patch })) };
}
