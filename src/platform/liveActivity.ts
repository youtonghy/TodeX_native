import type { LiveActivityPresenter } from '../session/liveActivity';

/** Live Activities are iOS only (`liveActivity.ios.ts`); elsewhere there is none. */
export const liveActivityPresenter: LiveActivityPresenter = {
  supported: () => false,
  show: async () => undefined,
  end: async () => undefined,
};
