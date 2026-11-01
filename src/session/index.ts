import { backends } from './backends';
import { CommandCatalog } from './composerSuggestions';
import { ConversationActions } from './conversationActions';
import { ConversationList } from './conversations';
import { HistoryKeys } from './historyKeys';
import { links } from './links';
import { ModelCatalog } from './models';
import { ReferenceSources } from './referenceSources';
import { Terminals } from './terminals';

/** The app's history keys, following the app's links. */
export const historyKeys = new HistoryKeys(links);
/** Workspaces and conversations of every backend. */
export const conversationList = new ConversationList(links, historyKeys);
/** Rename, delete, fork and pin. */
export const conversationActions = new ConversationActions(links, conversationList);
/** Model catalogs and the remembered model / effort per backend and agent. */
export const modelCatalog = new ModelCatalog(links);
/** Agent slash-command catalogs per backend and agent. */
export const commandCatalog = new CommandCatalog(links);
/** What the composer's `@` and `#` menus list besides workspace files. */
export const referenceSources = new ReferenceSources(links);
/** The workbench's terminals, running in each backend's PTY. */
export const terminals = new Terminals({
  send: (backendId, type, payload) => links.send(backendId, type, payload),
  tenantId: (backendId) => links.tenantId(backendId),
  listen: (events) => links.listen(events),
});

let started = false;

/** Connects the paired backends and starts the per-backend services; once, after the profiles loaded. */
export function startSession(): void {
  if (started) return;
  started = true;
  historyKeys.attach(backends);
  conversationList.attach();
  modelCatalog.attach();
  terminals.attach();
  links.attach();
}
