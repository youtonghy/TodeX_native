import { useRef, useState } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { getLocale, useT } from '../../i18n';
import type { Composition, HeatmapCell } from '../../session/usageStats';
import { formatUsageTokens } from '../components/format';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';

/** "Nov 18" in the app's language (the desktop's `shortDate`). */
export function shortDate(date: Date): string {
  return date.toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' });
}

const CELL = 11;
const GAP = 3;
/** Opacity of the primary colour per tier, 0 (no usage) to 5. */
const TIER_OPACITY = [0, 0.25, 0.42, 0.6, 0.8, 1];

/**
 * The activity heatmap (the desktop's profile card `cells`): a column per
 * week, Sunday at the top, scrolled to this week. A tap reads a day.
 */
export function ActivityHeatmap({ cells }: { cells: readonly (readonly HeatmapCell[])[] }) {
  const t = useT();
  const [primary, track] = useThemeColors(['primary', 'border']);
  const columns = cells[0]?.length ?? 0;
  const latest = cells.flat().filter((cell) => !cell.future).at(-1) ?? null;
  const [picked, setPicked] = useState<HeatmapCell | null>(null);
  const scroller = useRef<ScrollViewInstance>(null);
  const shown = picked ?? latest;
  const width = columns * (CELL + GAP) - GAP;
  const height = 7 * (CELL + GAP) - GAP;
  return (
    <View className="gap-2">
      <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}>
        <Svg width={width} height={height} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {cells.flatMap((row, rowIndex) => row.map((cell, column) => (cell.future ? null : (
            <Rect
              key={`${rowIndex}-${column}`}
              x={column * (CELL + GAP)}
              y={rowIndex * (CELL + GAP)}
              width={CELL}
              height={CELL}
              rx={2.5}
              fill={cell.tier ? primary : track}
              fillOpacity={cell.tier ? TIER_OPACITY[cell.tier] : 0.6}
              stroke={picked === cell ? primary : 'none'}
              strokeWidth={picked === cell ? 1.5 : 0}
              onPress={() => setPicked(cell)}
            />
          ))))}
        </Svg>
      </ScrollView>
      <View className="flex-row items-center justify-between gap-2">
        <Text size="xs" className="flex-1 text-muted" accessibilityLiveRegion="polite">
          {shown ? (shown.tokens
            ? t('usage.dayTokens', { date: shortDate(shown.date), tokens: formatUsageTokens(shown.tokens) })
            : t('usage.dayNone', { date: shortDate(shown.date) })) : ''}
        </Text>
        <Legend />
      </View>
    </View>
  );
}

/** "Less ▢▢▢▢▢ More". */
function Legend() {
  const t = useT();
  return (
    <View className="flex-row items-center gap-1" importantForAccessibility="no-hide-descendants">
      <Text size="xs" className="text-muted">{t('usage.less')}</Text>
      {TIER_OPACITY.slice(1).map((opacity) => <View key={opacity} className="size-2.5 rounded-sm bg-primary" style={{ opacity }} />)}
      <Text size="xs" className="text-muted">{t('usage.more')}</Text>
    </View>
  );
}

/**
 * Tokens by weekday × two-hour block (the desktop's `HeatmapChartCard`,
 * square-root scale): a tap reads a block.
 */
export function HourGrid({ rows, columns }: { rows: readonly { label: string; values: readonly number[] }[]; columns: readonly string[] }) {
  const max = Math.max(1, ...rows.flatMap((row) => row.values));
  const [picked, setPicked] = useState<{ row: number; column: number } | null>(null);
  const value = picked ? rows[picked.row]?.values[picked.column] ?? 0 : 0;
  return (
    <View className="gap-1">
      {rows.map((row, rowIndex) => (
        <View key={row.label} className="flex-row items-center gap-1">
          <Text size="xs" numberOfLines={1} className="w-9 text-muted">{row.label}</Text>
          {row.values.map((tokens, column) => {
            const selected = picked?.row === rowIndex && picked.column === column;
            return (
              <Pressable
                key={column}
                accessibilityLabel={`${row.label} ${columns[column] ?? ''}, ${formatUsageTokens(tokens)}`}
                onPress={() => setPicked({ row: rowIndex, column })}
                className={`h-5 flex-1 overflow-hidden rounded ${selected ? 'border border-foreground' : ''} bg-border/60`}
              >
                {tokens > 0 ? <View className="absolute inset-0 bg-primary" style={{ opacity: 0.15 + 0.85 * Math.sqrt(tokens / max) }} /> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
      <View className="flex-row gap-1" importantForAccessibility="no-hide-descendants">
        <View className="w-9" />
        {columns.map((label, index) => (
          <Text key={label} size="xs" numberOfLines={1} className="flex-1 text-center text-muted">{index % 2 === 0 ? label : ''}</Text>
        ))}
      </View>
      {picked ? (
        <Text size="xs" className="text-muted">{`${rows[picked.row]?.label ?? ''} ${columns[picked.column] ?? ''} · ${formatUsageTokens(value)}`}</Text>
      ) : null}
    </View>
  );
}

export type CompositionPart = { key: keyof Composition; label: string };

/**
 * A period's tokens split into input, output and the cache tokens counted
 * on top of input (the desktop's composition chart, summed over the period):
 * one stacked bar and a row per part.
 */
export function CompositionBar({ composition, parts, colors }: { composition: Composition; parts: readonly CompositionPart[]; colors: readonly string[] }) {
  const total = parts.reduce((sum, part) => sum + composition[part.key], 0);
  return (
    <View className="gap-3">
      <View className="h-3 flex-row overflow-hidden rounded-full bg-border/60">
        {total > 0 ? parts.map((part, index) => (
          <View key={part.key} style={{ flex: composition[part.key], backgroundColor: colors[index % colors.length] }} />
        )) : null}
      </View>
      <View className="gap-1.5">
        {parts.map((part, index) => (
          <View key={part.key} className="flex-row items-center gap-2" accessible accessibilityLabel={`${part.label}, ${formatUsageTokens(composition[part.key])}`}>
            <View className="size-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
            <Text size="sm" className="flex-1">{part.label}</Text>
            <Text size="sm" className="font-medium" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(composition[part.key])}</Text>
            <Text size="xs" className="w-11 text-right text-muted" style={{ fontVariant: ['tabular-nums'] }}>
              {total > 0 ? `${Math.round((composition[part.key] / total) * 100)}%` : '0%'}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export type ModelUsageRow = {
  provider: string;
  label: string;
  total: number;
  models: readonly { model: string; label: string; tokens: number }[];
};

/**
 * Tokens of the last 30 days broken down per agent and model: one stacked
 * bar per agent scaled to the busiest agent, with each model's legend row.
 */
export function ModelUsageChart({ rows, colors }: { rows: readonly ModelUsageRow[]; colors: readonly string[] }) {
  const [iconColor] = useThemeColors(['muted']);
  const top = Math.max(...rows.map((row) => row.total), 1);
  return (
    <View className="gap-4">
      {rows.map((row) => {
        const widthPercent = Math.max(4, Math.round((row.total / top) * 100));
        return (
          <View key={row.provider} className="gap-2">
            <View className="flex-row items-center gap-2">
              <ProviderIcon provider={row.provider} color={iconColor} size={14} />
              <Text size="sm" numberOfLines={1} className="flex-1 font-medium">{row.label}</Text>
              <Text size="sm" className="font-medium" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(row.total)}</Text>
            </View>
            <View className="h-3 overflow-hidden rounded-full bg-border/60">
              <View className="h-full flex-row overflow-hidden rounded-full" style={{ width: `${widthPercent}%` }}>
                {row.models.map((item, index) => (
                  <View
                    key={item.model}
                    style={{ flex: item.tokens, backgroundColor: colors[index % colors.length] }}
                  />
                ))}
              </View>
            </View>
            <View className="gap-1">
              {row.models.map((item, index) => (
                <View
                  key={item.model}
                  accessible
                  accessibilityLabel={`${row.label} ${item.label}, ${formatUsageTokens(item.tokens)}`}
                  className="flex-row items-center gap-2"
                >
                  <View className="size-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
                  <Text size="xs" numberOfLines={1} className="flex-1 text-muted">{item.label}</Text>
                  <Text size="xs" className="font-medium" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(item.tokens)}</Text>
                  <Text size="xs" className="w-10 text-right text-muted" style={{ fontVariant: ['tabular-nums'] }}>
                    {row.total > 0 ? `${Math.round((item.tokens / row.total) * 100)}%` : '0%'}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}
