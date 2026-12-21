import { useRef, useState, type ReactNode } from 'react';

/** Horizontal touch movement reveals actions; vertical gestures remain page scrolling.
 * A deliberate action tap, not the swipe itself, stars a song or opens its request. */
export function SingerSearchResultRow({ children, actions, onReveal }: {
  children: ReactNode; actions?: ReactNode; onReveal?: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const start = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  const row = useRef<HTMLLIElement>(null);
  const suppress = useRef(false);
  const actionStart = useRef<{ x: number; y: number; id: number; button: HTMLButtonElement } | undefined>(undefined);
  const activated = useRef<HTMLButtonElement | undefined>(undefined);
  return <li ref={row} className="singer-result-row singer-search-swipe-row" data-revealed={revealed}>
    <div className="singer-search-swipe-content"
      onPointerDown={event => {
        suppress.current = false;
        start.current = actions && event.pointerType === 'touch' && event.isPrimary ?
          { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      }}
      onPointerUp={event => {
        const point = start.current;
        start.current = undefined;
        if (!point || point.id !== event.pointerId) return;
        const x = event.clientX - point.x, y = event.clientY - point.y;
        if (Math.abs(x) < 48 || Math.abs(x) < Math.abs(y) * 1.5) return;
        suppress.current = true;
        setRevealed(x < 0);
        if (x < 0) onReveal?.();
      }}
      onPointerCancel={() => { start.current = undefined; }}
      onClickCapture={event => {
        if (suppress.current && event.detail > 0) {
          suppress.current = false;
          event.preventDefault(); event.stopPropagation();
        }
      }}>{children}</div>
    {actions && revealed && <div className="singer-search-quick-actions"
      onPointerDown={event => {
        activated.current = undefined;
        const button = (event.target as Element).closest<HTMLButtonElement>('button:not(:disabled)');
        actionStart.current = button && event.pointerType === 'touch' && event.isPrimary ?
          { id: event.pointerId, x: event.clientX, y: event.clientY, button } : undefined;
      }}
      onPointerCancel={() => { actionStart.current = undefined; }}
      onPointerUp={event => {
        const point = actionStart.current;
        actionStart.current = undefined;
        if (!point || point.id !== event.pointerId || point.button.disabled || !point.button.contains(event.target as Node) ||
            Math.abs(event.clientX - point.x) > 10 || Math.abs(event.clientY - point.y) > 10) return;
        // WKWebView/Chromium may suppress the next compatibility click after a
        // horizontal gesture. Activate on the deliberate second tap and ignore
        // the compatibility click if it is dispatched, so a request cannot double.
        activated.current = point.button;
        point.button.click();
      }}
      onClickCapture={event => {
        if (event.detail > 0 && activated.current?.contains(event.target as Node)) {
          activated.current = undefined;
          event.preventDefault(); event.stopPropagation();
        }
      }}>
      {actions}<button type="button" className="singer-text-action"
        onClick={() => { setRevealed(false); row.current?.querySelector<HTMLButtonElement>('.singer-song-link')?.focus(); }}>Done</button>
    </div>}
  </li>;
}
