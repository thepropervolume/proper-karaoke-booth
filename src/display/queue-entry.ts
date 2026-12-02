import type { SingerQueueDisplayState } from '../shared/singer-queue-display';
import { SingerQueueBoard } from './singer-queue';

declare global {
  interface Window {
    tpvQueueDisplay: {
      ready(): void;
      subscribe(callback: (view: SingerQueueDisplayState) => void): () => void;
      onPage(callback: (direction: -1 | 1) => void): () => void;
    };
  }
}

const board = new SingerQueueBoard(document.querySelector<HTMLElement>('#singer-queue')!);
const stopState = window.tpvQueueDisplay.subscribe(view => board.update(view));
const stopPage = window.tpvQueueDisplay.onPage(direction => board.changePage(direction));
window.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const direction = event.key === 'PageUp' || event.key === 'ArrowLeft' ? -1 : event.key === 'PageDown' || event.key === 'ArrowRight' ? 1 : 0;
  if (direction && board.changePage(direction)) event.preventDefault();
});
window.addEventListener('beforeunload', () => {
  stopPage();
  stopState();
  board.dispose();
}, { once: true });
window.tpvQueueDisplay.ready();
