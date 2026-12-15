import { chat } from './chat.mjs';
import { conversations } from './conversations.mjs';
import { fold } from './fold.mjs';
import { offline } from './offline.mjs';
import { pair } from './pair.mjs';
import { plan } from './plan.mjs';
import { routes } from './routes.mjs';
import { appearance, language } from './settings.mjs';
import { split } from './split.mjs';
import { workbench } from './workbench.mjs';

/**
 * Every flow, in running order: `{ name, title, run(app), devices?, setup? }`.
 * The setup flow pairs the app and seeds the backend for the others, which
 * each start from a relaunched app and do not build on one another. The last
 * two leave more behind when they fail: a restarted backend, another language.
 */
export const flows = [pair, conversations, ...chat, plan, appearance, workbench, ...split, fold, routes, offline, language];
