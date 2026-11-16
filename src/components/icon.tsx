import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, JSX } from 'react';
import { withUniwind } from 'uniwind';
import type { IconProps } from './beui/beui/primitives/render-icon';

/** Ionicons that take theme colours through `className` (e.g. `text-muted`). */
export const Icon = withUniwind(Ionicons);

export type IconName = ComponentProps<typeof Ionicons>['name'];

type IconSourceComponent = (props: IconProps) => JSX.Element;

const sources = new Map<IconName, IconSourceComponent>();

/**
 * An Ionicon as a beUI icon source (`startIcon`, `icon`, `leftIcon`, …): a
 * component given `{ size, color }` by the beUI control, which picks both for
 * its size and state. One component per name, so props stay stable.
 */
export function ionicon(name: IconName): IconSourceComponent {
  let source = sources.get(name);
  if (!source) {
    source = function IoniconSource({ size, color }: IconProps) {
      return <Ionicons name={name} size={size} color={typeof color === 'string' ? color : undefined} />;
    };
    sources.set(name, source);
  }
  return source;
}
