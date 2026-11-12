import type { OmpPlugin, OmpPluginList, OmpPluginOperation, V2ApiClient } from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';
import type { Notify, Timers } from './cliSettings';
import { OperationPoller } from './pluginOperations';
import { createStore, type Store } from './store';

/*
 * omp's user-scope plugins, managed through `omp plugin` on the backend
 * (ported from the desktop's `components/cli/OmpPluginsTab.tsx`). Switches
 * apply at once; installs, removals and upgrades run in the background and
 * are polled every 1.5 s until they end.
 */

type Action = OmpPluginOperation['action'];

export const OMP_RUNNING: Record<Action, MessageKey> = {
  install: 'ompPlugins.installing',
  uninstall: 'ompPlugins.uninstalling',
  upgrade: 'ompPlugins.upgrading',
};

const DONE: Record<Action, MessageKey> = {
  install: 'ompPlugins.installed',
  uninstall: 'ompPlugins.uninstalled',
  upgrade: 'ompPlugins.upgraded',
};

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export type OmpPluginsApi = Pick<V2ApiClient, 'listOmpPlugins' | 'setOmpPluginEnabled' | 'startOmpPluginOperation' | 'getOmpPluginOperation'>;

export type OmpPluginsState = { list?: OmpPluginList; loadError?: string; toggling?: string };

export class OmpPlugins {
  readonly state: Store<OmpPluginsState> = createStore<OmpPluginsState>({});
  readonly operation: OperationPoller<OmpPluginOperation>;

  constructor(private readonly api: () => OmpPluginsApi | null, private readonly notify: Notify, timers?: Timers) {
    this.operation = new OperationPoller<OmpPluginOperation>({
      timers,
      read: (id) => this.client().getOmpPluginOperation(id),
      onReadFailed: (operation, error) => ({ ...operation, status: 'failed', error: errorText(error, t('ompPlugins.readFailed')) }),
      onFinished: async (next) => {
        if (next.status === 'succeeded') this.notify({ status: 'success', title: t(DONE[next.action], { name: next.spec }) });
        else this.notify({ status: 'danger', title: t('ompPlugins.failed', { name: next.spec, message: next.error ?? '' }) });
        await this.load();
      },
    });
  }

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const list = await this.client().listOmpPlugins();
      this.state.set((state) => ({ ...state, list }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('ompPlugins.readFailed')) }));
    }
  }

  async toggle(plugin: OmpPlugin, enabled: boolean): Promise<void> {
    this.state.set((state) => ({ ...state, toggling: plugin.name }));
    try {
      const list = await this.client().setOmpPluginEnabled(plugin.name, enabled);
      this.state.set((state) => ({ ...state, list }));
    } catch (error) {
      this.notify({ status: 'danger', title: errorText(error, t('ompPlugins.toggleFailed')) });
    } finally {
      this.state.set((state) => ({ ...state, toggling: undefined }));
    }
  }

  async start(action: Action, spec: string): Promise<boolean> {
    try {
      this.operation.track(await this.client().startOmpPluginOperation(action, spec));
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: errorText(error, t('ompPlugins.failed', { name: spec, message: '' })) });
      return false;
    }
  }

  dispose(): void {
    this.operation.dispose();
  }

  private client(): OmpPluginsApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}
