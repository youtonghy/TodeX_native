import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { withUniwind } from 'uniwind';
import { links } from '../../session/links';
import { useLinkStatus } from '../../session/useLinks';

const StyledImage = withUniwind(Image);

/** The newest screenshot id among the agent's actions (the desktop's `latestShotId`). */
export function latestShotId(actions: readonly { shotId?: string }[]): string | undefined {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const shotId = actions[index].shotId;
    if (shotId) return shotId;
  }
  return undefined;
}

/**
 * The latest screenshot the agent took (`GET …/agent-shots/{shotId}`), the
 * fallback of the live views while no frame is there. Loads only when
 * `enabled`; keeps the last one shown until a newer one loaded.
 */
export function useAgentShot(backendId: string, conversationId: string, shotId: string | undefined, enabled: boolean): string | null {
  const linkOpen = useLinkStatus(backendId).phase === 'open';
  const [shot, setShot] = useState<{ shotId: string; uri: string } | null>(null);
  useEffect(() => {
    if (!enabled || !linkOpen || !shotId || shot?.shotId === shotId) return;
    const api = links.link(backendId)?.api();
    if (!api) return;
    let alive = true;
    api.getAgentShot(conversationId, shotId).then(
      (next) => { if (alive) setShot({ shotId, uri: next.dataUrl }); },
      () => { /* an expired shot leaves the previous one */ },
    );
    return () => { alive = false; };
  }, [backendId, conversationId, enabled, linkOpen, shot?.shotId, shotId]);
  return shot?.uri ?? null;
}

/**
 * A live frame or screenshot at its own aspect ratio (16:10 until known),
 * fitted to the width. Frames replace each other without a fade.
 */
export function LiveImage({ uri, width, height, label }: { uri: string; width?: number; height?: number; label: string }) {
  // Frames carry their size; a screenshot's comes with the loaded image.
  const [loaded, setLoaded] = useState(16 / 10);
  const ratio = width && height ? width / height : loaded;
  return (
    <View className="w-full overflow-hidden rounded-lg border border-border bg-surface" style={{ aspectRatio: ratio }}>
      <StyledImage
        source={{ uri }}
        contentFit="contain"
        transition={0}
        className="flex-1"
        accessibilityLabel={label}
        onLoad={(event) => {
          if (event.source.width && event.source.height) setLoaded(event.source.width / event.source.height);
        }}
      />
    </View>
  );
}
