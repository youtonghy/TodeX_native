import { useEffect } from 'react';
import { useT } from '../../i18n';
import { meshGroups } from '../../session';
import { useNotify } from '../notify';

/** Shows device group notices: a device asking to join, or this device removed (the desktop's toasts). */
export function MeshNoticeBridge() {
  const t = useT();
  const notify = useNotify();
  useEffect(() => meshGroups.onNotice((notice) => {
    if (notice.kind === 'removed') {
      notify({ status: 'warning', title: t('mesh.removedNotice', { name: notice.groupName }) });
      return;
    }
    notify({
      title: t('mesh.joinRequestedNotice', { name: notice.request.deviceName, group: notice.request.groupName }),
      description: t('mesh.joinRequestedCode', { code: notice.request.verificationCode }),
    });
  }), [notify, t]);
  return null;
}
