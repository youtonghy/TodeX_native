import { backends } from './backends';
import { ConversationActions } from './conversationActions';
import { ConversationList } from './conversations';
import { HistoryKeys } from './historyKeys';
import { links } from './links';
import { ModelCatalog } from './models';

/** The app's history keys, following the app's links. */
export const historyKeys = new HistoryKeys(links);
/** Workspaces and conversations of every backend. */
export const conversationList = new ConversationList(links, historyKeys);
/** Rename, delete, fork and pin. */
export const conversationActions = new ConversationActions(links, conversationList);
/** Model catalogs and the remembered model / effort per backend and agent. */
export const modelCatalog = new ModelCatalog(links);

let started = false;

/** Connects the paired backends and starts the per-backend services; once, after the profiles loaded. */
export function startSession(): void {
  if (started) return;
  started = true;
  historyKeys.attach(backends);
  conversationList.attach();
  modelCatalog.attach();
  links.attach();
}
