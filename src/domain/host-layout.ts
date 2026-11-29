export type Layout = 'standard' | 'rotation' | 'library';
export type HostPanelSizes = { sidebar: number; queue: number; preview: number; libraryQueue: number };
export type PreviewPosition = 'above' | 'below';
export const HOST_PANELS = [
  { id: 'navigation', label: 'Navigation Sidebar' },
  { id: 'library', label: 'Library Explorer' },
  { id: 'queue', label: 'Song Queue' },
  { id: 'preview', label: 'Preview Container' },
  { id: 'playback', label: 'Playback Controls' },
] as const;
export type HostPanelId = typeof HOST_PANELS[number]['id'];
export type HostVisiblePanels = Record<HostPanelId, boolean>;
export type HostViewLayout = {
  layout: Layout;
  hostPreviewPosition: PreviewPosition;
  hostPanelSizes: HostPanelSizes;
  hostVisiblePanels: HostVisiblePanels;
};
export type HostWorkspaceView = HostViewLayout & { name: string };
export type HostLayoutSettings = Omit<HostViewLayout, 'layout'> & {
  hostWorkspaceViews: HostWorkspaceView[];
  hostWorkspaceViewName: string;
  singerScreenEnabled: boolean;
  singerScreenPort: number;
};
export const DEFAULT_HOST_PANEL_SIZES: Readonly<HostPanelSizes> = Object.freeze({ sidebar: 196, queue: 350, preview: 190, libraryQueue: 210 });
export const DEFAULT_HOST_VISIBLE_PANELS: Readonly<HostVisiblePanels> = Object.freeze({
  navigation: true, library: true, queue: true, preview: true, playback: true,
});
export const DEFAULT_HOST_LAYOUT: Readonly<HostLayoutSettings> = Object.freeze({
  hostPreviewPosition: 'above', hostPanelSizes: DEFAULT_HOST_PANEL_SIZES, hostVisiblePanels: DEFAULT_HOST_VISIBLE_PANELS,
  hostWorkspaceViews: [], hostWorkspaceViewName: '', singerScreenEnabled: false, singerScreenPort: 4051,
});
export const HOST_PANEL_LIMITS = { sidebar: [140, 340], queue: [260, 1000], preview: [90, 600], libraryQueue: [100, 800] } as const;
export const MAX_WORKSPACE_VIEWS = 50;
export const MAX_WORKSPACE_VIEW_NAME = 60;

function parsePanelSizes(supplied: unknown): HostPanelSizes {
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) || Object.keys(supplied).some(key => !Object.hasOwn(HOST_PANEL_LIMITS, key)))
    throw new Error('Panel sizes must contain sidebar, queue, preview and libraryQueue dimensions.');
  const sizes = { ...DEFAULT_HOST_PANEL_SIZES, ...supplied };
  for (const key of Object.keys(HOST_PANEL_LIMITS) as (keyof HostPanelSizes)[]) {
    const [minimum, maximum] = HOST_PANEL_LIMITS[key];
    if (!Number.isInteger(sizes[key]) || sizes[key] < minimum || sizes[key] > maximum) throw new Error(`The ${key} panel size must be between ${minimum} and ${maximum} pixels.`);
  }
  return sizes;
}

function parseVisiblePanels(supplied: unknown): HostVisiblePanels {
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) ||
      Object.keys(supplied).length !== HOST_PANELS.length ||
      HOST_PANELS.some(({ id }) => !Object.hasOwn(supplied, id) || typeof (supplied as Record<string, unknown>)[id] !== 'boolean'))
    throw new Error('Set the visibility of each of the five workspace panels.');
  return Object.fromEntries(HOST_PANELS.map(({ id }) => [id, (supplied as Record<string, unknown>)[id]])) as HostVisiblePanels;
}

function parsePreviewPosition(position: unknown): PreviewPosition {
  if (position !== 'above' && position !== 'below') throw new Error('Choose Above Queue or Below Queue for the singer preview.');
  return position;
}

export function isHostLayout(value: unknown): value is Layout {
  return value === 'standard' || value === 'rotation' || value === 'library';
}

function parseViewName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_WORKSPACE_VIEW_NAME || /[\x00-\x1f\x7f]/.test(value))
    throw new Error(`Name the workspace view using 1–${MAX_WORKSPACE_VIEW_NAME} characters.`);
  return value.trim();
}

export function findHostWorkspaceView(views: readonly HostWorkspaceView[], name: string): HostWorkspaceView | undefined {
  const key = name.trim().toLocaleLowerCase('en-US');
  return views.find(view => view.name.toLocaleLowerCase('en-US') === key);
}

function parseHostWorkspaceViews(supplied: unknown): HostWorkspaceView[] {
  if (!Array.isArray(supplied) || supplied.length > MAX_WORKSPACE_VIEWS)
    throw new Error(`Save up to ${MAX_WORKSPACE_VIEWS} workspace views.`);
  const views: HostWorkspaceView[] = [];
  for (const entry of supplied) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !isHostLayout(entry.layout))
      throw new Error('Choose a built-in layout for each saved workspace view.');
    const name = parseViewName(entry.name);
    if (findHostWorkspaceView(views, name)) throw new Error('Use a different name for each saved workspace view.');
    views.push({
      name, layout: entry.layout,
      hostPreviewPosition: parsePreviewPosition(entry.hostPreviewPosition),
      hostPanelSizes: parsePanelSizes(entry.hostPanelSizes),
      hostVisiblePanels: parseVisiblePanels(entry.hostVisiblePanels),
    });
  }
  return views;
}

export function parseHostLayout(value: Record<string, unknown>): HostLayoutSettings {
  const position = value.hostPreviewPosition === undefined ? DEFAULT_HOST_LAYOUT.hostPreviewPosition : value.hostPreviewPosition;
  // Migrate the old Hidden choice out of position so the checkbox has one source of truth.
  const hostPreviewPosition = position === 'hidden' ? 'above' : parsePreviewPosition(position);
  const hostVisiblePanels = parseVisiblePanels(value.hostVisiblePanels === undefined ? DEFAULT_HOST_VISIBLE_PANELS : value.hostVisiblePanels);
  if (position === 'hidden') hostVisiblePanels.preview = false;
  const hostPanelSizes = parsePanelSizes(value.hostPanelSizes === undefined ? DEFAULT_HOST_PANEL_SIZES : value.hostPanelSizes);
  const hostWorkspaceViews = parseHostWorkspaceViews(value.hostWorkspaceViews === undefined ? [] : value.hostWorkspaceViews);
  const selected = value.hostWorkspaceViewName === undefined ? '' : value.hostWorkspaceViewName;
  const hostWorkspaceViewName = selected === '' ? '' : findHostWorkspaceView(hostWorkspaceViews, parseViewName(selected))?.name;
  if (hostWorkspaceViewName === undefined) throw new Error('Select an existing workspace view.');
  const enabled = value.singerScreenEnabled === undefined ? false : value.singerScreenEnabled, port = value.singerScreenPort === undefined ? 4051 : value.singerScreenPort;
  if (typeof enabled !== 'boolean' || !Number.isInteger(port) || (port as number) < 1024 || (port as number) > 65535)
    throw new Error('Singer-screen sharing needs an enabled checkbox and a port from 1024 to 65535.');
  return { hostPreviewPosition, hostVisiblePanels, hostPanelSizes, hostWorkspaceViews, hostWorkspaceViewName, singerScreenEnabled: enabled, singerScreenPort: port as number };
}

export function builtInHostView(layout: Layout, sizes: HostPanelSizes, width: number) {
  const queue = layout === 'rotation' ? Math.max(360, Math.min(1000, Math.round(width * .4))) : layout === 'standard' ? DEFAULT_HOST_PANEL_SIZES.queue : sizes.queue;
  return { layout, hostWorkspaceViewName: '', hostVisiblePanels: { ...DEFAULT_HOST_VISIBLE_PANELS }, hostPanelSizes: { ...sizes, queue } };
}

export function selectHostWorkspaceView({ name, ...view }: HostWorkspaceView): HostViewLayout & Pick<HostLayoutSettings, 'hostWorkspaceViewName'> {
  return { ...view, hostWorkspaceViewName: name };
}

export function saveHostWorkspaceView(views: readonly HostWorkspaceView[], name: string, view: HostViewLayout) {
  const entry = { ...view, name: parseViewName(name) };
  const previous = findHostWorkspaceView(views, name);
  const hostWorkspaceViews = previous ? views.map(saved => saved === previous ? entry : saved) : [...views, entry];
  return { hostWorkspaceViews: parseHostWorkspaceViews(hostWorkspaceViews), hostWorkspaceViewName: entry.name };
}

/** Clamp to the current viewport without overwriting the saved desktop layout. */
export function fittedHostPanels(sizes: HostPanelSizes, width: number, height: number, sidebarVisible = true): HostPanelSizes {
  const sidebar = Math.max(140, Math.min(sizes.sidebar, Math.max(140, width * .24)));
  const queue = Math.max(260, Math.min(sizes.queue, width - (sidebarVisible ? sidebar : 0) - 312));
  return { sidebar: Math.round(sidebar), queue: Math.round(queue), preview: Math.round(Math.max(90, Math.min(sizes.preview, height * .4))), libraryQueue: Math.round(Math.max(100, Math.min(sizes.libraryQueue, height * .45))) };
}
