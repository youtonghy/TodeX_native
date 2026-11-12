import { isConflictError } from '@todex/protocol/connectionError';
import type { PiMcpDocument, PiMcpExposure, PiMcpServerConfig, V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';
import type { Notify } from './cliSettings';
import { createStore, type Store } from './store';

/*
 * Pi's global `mcp.json` (`/v2/providers/pi/mcp`), ported from the desktop's
 * `lib/piMcp.ts` (the server form model and Pi's validation rules) and
 * `components/cli/PiMcpTab.tsx` (`usePiMcp`: every change written at once; a
 * stale revision reloads the file and asks the user to redo the change).
 */

/** Server exposures, Pi's default first. */
export const PI_MCP_EXPOSURES: PiMcpExposure[] = ['codemode', 'deferred', 'direct', 'hidden'];

export type PiMcpTransport = 'stdio' | 'http';

/** The fields of a server entry the form edits; `args` one per line, `env` and `headers` as `KEY=VALUE` lines. */
export type PiMcpForm = {
  name: string;
  transport: PiMcpTransport;
  command: string;
  args: string;
  env: string;
  cwd: string;
  url: string;
  headers: string;
  exposure: PiMcpExposure;
  description: string;
  timeout: string;
};

const FORM_KEYS = ['type', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'exposure', 'description', 'timeout'];
const STDIO_KEYS = ['command', 'args', 'env', 'cwd'];
const HTTP_KEYS = ['url', 'headers', 'oauth', 'auth'];
const SERVER_NAME = /^[A-Za-z0-9_-]+$/;

export const PI_MCP_TEMPLATE: PiMcpServerConfig = { command: 'npx', args: ['-y', ''] };

export function piMcpTransport(entry: PiMcpServerConfig): PiMcpTransport {
  return typeof entry.url === 'string' && entry.type !== 'stdio' ? 'http' : 'stdio';
}

/** The exposure shown for an entry; Pi reads the old `codemode-deferred` as `codemode`. */
export function piMcpExposure(entry: PiMcpServerConfig): PiMcpExposure | undefined {
  return entry.exposure === 'codemode-deferred' ? 'codemode' : entry.exposure;
}

const lines = (map: unknown) =>
  map && typeof map === 'object' ? Object.entries(map).map(([key, value]) => `${key}=${String(value)}`).join('\n') : '';

export function piMcpForm(name: string, entry: PiMcpServerConfig): PiMcpForm {
  const exposure = piMcpExposure(entry);
  return {
    name,
    transport: piMcpTransport(entry),
    command: typeof entry.command === 'string' ? entry.command : '',
    args: Array.isArray(entry.args) ? entry.args.join('\n') : '',
    env: lines(entry.env),
    cwd: typeof entry.cwd === 'string' ? entry.cwd : '',
    url: typeof entry.url === 'string' ? entry.url : '',
    headers: lines(entry.headers),
    exposure: exposure && PI_MCP_EXPOSURES.includes(exposure) ? exposure : 'codemode',
    description: typeof entry.description === 'string' ? entry.description : '',
    timeout: typeof entry.timeout === 'number' ? String(entry.timeout) : '',
  };
}

/** `KEY=VALUE` lines as a map; blank lines are skipped, a line without `=` is an error. */
export function parseKeyValues(text: string): Record<string, string> | null {
  const map: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const at = line.indexOf('=');
    if (at <= 0) return null;
    map[line.slice(0, at).trim()] = line.slice(at + 1);
  }
  return map;
}

/**
 * The entry the form describes, on top of `base`: keys the form does not
 * edit (`toolExposure`, `oauth`, `enabled`, ...) are kept, and the other
 * transport's keys are dropped.
 */
export function piMcpEntry(form: PiMcpForm, base: PiMcpServerConfig): PiMcpServerConfig {
  const entry: PiMcpServerConfig = { ...base };
  const dropped = form.transport === 'stdio' ? HTTP_KEYS : STDIO_KEYS;
  for (const key of [...FORM_KEYS, ...dropped]) delete entry[key];
  const set = (key: string, value: unknown) => {
    const empty = value === '' || (Array.isArray(value) && value.length === 0) || (value && typeof value === 'object' && Object.keys(value).length === 0);
    if (!empty) entry[key] = value;
  };
  // Keep an explicit `type` only when it still names this transport.
  if (base.type && (base.type === 'stdio') === (form.transport === 'stdio')) set('type', base.type);
  if (form.transport === 'stdio') {
    set('command', form.command.trim());
    set('args', form.args.split('\n').filter((arg) => arg.trim() !== ''));
    set('env', parseKeyValues(form.env) ?? {});
    set('cwd', form.cwd.trim());
  } else {
    set('url', form.url.trim());
    set('headers', parseKeyValues(form.headers) ?? {});
  }
  if (form.exposure !== 'codemode') entry.exposure = form.exposure;
  set('description', form.description.trim());
  if (form.timeout.trim()) entry.timeout = Number(form.timeout);
  return entry;
}

export type PiMcpFormError = 'name' | 'nameTaken' | 'command' | 'url' | 'env' | 'headers' | 'timeout';

/** The first problem with the form, by Pi's rules; `others` are the names of the other servers. */
export function piMcpFormError(form: PiMcpForm, others: readonly string[]): PiMcpFormError | null {
  if (!SERVER_NAME.test(form.name)) return 'name';
  if (others.some((other) => other.replace(/-/g, '_') === form.name.replace(/-/g, '_'))) return 'nameTaken';
  if (form.transport === 'stdio') {
    if (!form.command.trim()) return 'command';
    if (!parseKeyValues(form.env)) return 'env';
  } else {
    if (!/^https?:\/\/[^/\s]/.test(form.url.trim())) return 'url';
    if (!parseKeyValues(form.headers)) return 'headers';
  }
  if (form.timeout.trim() && !(Number(form.timeout) > 0)) return 'timeout';
  return null;
}

/** One line naming where a server runs or connects. */
export function piMcpTarget(entry: PiMcpServerConfig): string {
  if (piMcpTransport(entry) === 'http') return typeof entry.url === 'string' ? entry.url : '';
  return [entry.command, ...(Array.isArray(entry.args) ? entry.args : [])].filter(Boolean).join(' ');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The JSON view's text as a server entry; `null` unless it is an object. */
export function parsePiMcpEntry(text: string): PiMcpServerConfig | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** The patch that saves `entry` as `name`, removing the old name when renamed. */
export function piMcpServerPatch(previousName: string | null, name: string, entry: PiMcpServerConfig): Record<string, PiMcpServerConfig | null> {
  const patch: Record<string, PiMcpServerConfig | null> = { [name]: entry };
  if (previousName && previousName !== name) patch[previousName] = null;
  return patch;
}

/** The entry with its switch set: on removes `enabled` (the default), off writes `false`. */
export function piMcpToggled(entry: PiMcpServerConfig, enabled: boolean): PiMcpServerConfig {
  const next = { ...entry };
  if (enabled) delete next.enabled;
  else next.enabled = false;
  return next;
}

export type PiMcpPatch = Parameters<V2ApiClient['patchPiMcp']>[1];

export type PiMcpApi = Pick<V2ApiClient, 'getPiMcp' | 'patchPiMcp' | 'listPiPlugins' | 'setPiPluginState'>;

export type PiMcpState = { doc?: PiMcpDocument; loadError?: string; busy: boolean };

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export class PiMcp {
  readonly state: Store<PiMcpState> = createStore<PiMcpState>({ busy: false });

  constructor(private readonly api: () => PiMcpApi | null, private readonly notify: Notify) {}

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const doc = await this.client().getPiMcp();
      this.state.set((state) => ({ ...state, doc }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('piMcp.readFailed')) }));
    }
  }

  /** Writes `patch` at once; resolves `false` when it was not written (a conflict reloads the file). */
  async apply(patch: PiMcpPatch): Promise<boolean> {
    const { doc } = this.state.get();
    const api = this.api();
    if (!doc || !api) return false;
    this.state.set((state) => ({ ...state, busy: true }));
    try {
      const next = await api.patchPiMcp(doc.revision, patch);
      this.state.set((state) => ({ ...state, doc: next }));
      return true;
    } catch (error) {
      if (isConflictError(error)) {
        this.notify({ status: 'warning', title: t('piMcp.conflict') });
        await this.load();
      } else {
        this.notify({ status: 'danger', title: errorText(error, t('piMcp.saveFailed')) });
      }
      return false;
    } finally {
      this.state.set((state) => ({ ...state, busy: false }));
    }
  }

  /** Turns `builtin:mcp` on in `settings.json` (the Plugins switch), then rereads the file. */
  async enableBuiltin(): Promise<void> {
    this.state.set((state) => ({ ...state, busy: true }));
    try {
      const api = this.client();
      const list = await api.listPiPlugins();
      await api.setPiPluginState(list.revision, { builtin: 'mcp' }, true);
    } catch (error) {
      this.notify(isConflictError(error)
        ? { status: 'warning', title: t('piPlugins.conflict') }
        : { status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
    } finally {
      this.state.set((state) => ({ ...state, busy: false }));
    }
    await this.load();
  }

  private client(): PiMcpApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}
