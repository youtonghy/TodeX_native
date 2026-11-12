/**
 * How conversation alerts reach this device. Today every alert is a local
 * notification the app posts itself while it runs (`LocalPushChannel`): the
 * backend has no push service. Once it registers device tokens (APNs on iOS,
 * FCM on Android), a remote channel implements this interface and
 * `NotificationService` registers its token with each paired backend when
 * alerts are turned on and withdraws it when they are turned off, so alerts
 * also arrive while the app is not running.
 */
export type PushToken = {
  /** The push service the token belongs to. */
  service: 'apns' | 'fcm';
  token: string;
};

export interface PushChannel {
  /** `local`: the app posts alerts itself; a remote channel also gets them from the backend. */
  readonly kind: 'local' | 'remote';
  /** This device's push token, or null when the channel has none (local delivery, or the system refused one). */
  deviceToken(): Promise<PushToken | null>;
  /** Asks one backend to push alerts to `token`. */
  register(backendId: string, token: PushToken): Promise<void>;
  /** Asks one backend to stop pushing to this device. */
  unregister(backendId: string): Promise<void>;
}

/** Local delivery only: no token, nothing to register. */
export class LocalPushChannel implements PushChannel {
  readonly kind = 'local';

  deviceToken(): Promise<PushToken | null> {
    return Promise.resolve(null);
  }

  register(): Promise<void> {
    return Promise.resolve();
  }

  unregister(): Promise<void> {
    return Promise.resolve();
  }
}

export const pushChannel: PushChannel = new LocalPushChannel();
