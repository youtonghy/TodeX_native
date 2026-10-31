import { backends } from './backends';
import { HistoryKeys } from './historyKeys';
import { links } from './links';

/** The app's history keys, following the app's links. */
export const historyKeys = new HistoryKeys(links);

let started = false;

/** Connects the paired backends and starts the per-backend services; once, after the profiles loaded. */
export function startSession(): void {
  if (started) return;
  started = true;
  historyKeys.attach(backends);
  links.attach();
}
