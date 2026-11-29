import { isConfigSyncSelectable, type ConfigSyncCategory, type ConfigSyncItem, type ConfigSyncResult } from '@todex/protocol/configSync';
import { memo, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../../i18n';
import type { ConfigSync } from '../../../session/configSync';
import { configSyncItemText, type ConfigSyncRow } from '../../../session/configSyncView';
import { Button } from '@todex/beui/beui/components/button';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Collapsible } from '../../collapsible';
import { Icon } from '../../icon';
import { Tag } from '../../tag';
import { Text } from '../../text';
import { STATUS_TONES, rowNotes, rowTitle } from './labels';

type Names = { source: string; target: string };

/**
 * One category of the sync (the desktop's `CategorySection`): a fold whose
 * header counts the ticks, with select all / none, and identical items
 * behind a toggle. Categories outside the page's preset start folded.
 */
export function CategorySection({ sync, category, rows, selected, results, names, locked }: {
  sync: ConfigSync;
  category: ConfigSyncCategory;
  rows: ConfigSyncRow[];
  selected: ReadonlySet<string>;
  results: ReadonlyMap<string, ConfigSyncResult>;
  names: Names;
  locked: boolean;
}) {
  const t = useT();
  const [showSame, setShowSame] = useState(false);
  // A row that was just written stays in view even though it now matches.
  const isSame = (row: ConfigSyncRow) => row.status === 'same' && !results.has(row.key);
  const same = rows.filter(isSame);
  const shown = showSame ? rows : rows.filter((row) => !isSame(row));
  const selectable = rows.filter((row) => row.entry && isConfigSyncSelectable(row.entry.status)).map((row) => row.key);
  const ticked = selectable.filter((key) => selected.has(key)).length;
  const allOn = selectable.length > 0 && ticked === selectable.length;
  return (
    <Collapsible
      defaultOpen={sync.categories.includes(category)}
      header={(
        <View>
          <Text className="font-medium">{t(`configSync.category.${category}`)}</Text>
          <Text size="sm" className="tabular-nums text-muted">{t('configSync.categoryCount', { selected: ticked, total: rows.length })}</Text>
        </View>
      )}
    >
      <View className="gap-1 pb-3">
        {selectable.length > 1 && !locked ? (
          <Button size="sm" variant="ghost" className="self-start" onPress={() => sync.toggleEntries(selectable, !allOn)}>
            {allOn ? t('configSync.selectNone') : t('configSync.selectAll')}
          </Button>
        ) : null}
        {shown.map((row) => (
          <SyncRow
            key={row.key}
            sync={sync}
            row={row}
            checked={selected.has(row.key)}
            result={results.get(row.key)}
            names={names}
            locked={locked}
          />
        ))}
        {same.length ? (
          <Button size="sm" variant="ghost" className="self-start" onPress={() => setShowSame((value) => !value)}>
            {showSame ? t('configSync.hideSame') : t('configSync.showSame', { count: same.length })}
          </Button>
        ) : null}
      </View>
    </Collapsible>
  );
}

/** One item: tick, title, status, notes; unfolds to both sides' values. */
const SyncRow = memo(function SyncRow({ sync, row, checked, result, names, locked }: {
  sync: ConfigSync;
  row: ConfigSyncRow;
  checked: boolean;
  result: ConfigSyncResult | undefined;
  names: Names;
  locked: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const selectable = Boolean(row.entry && isConfigSyncSelectable(row.entry.status));
  const title = rowTitle(t, row);
  const notes = rowNotes(t, row);
  return (
    <View className="gap-1.5 border-t border-border py-2.5">
      <View className="flex-row items-start gap-3">
        {row.entry ? (
          <View className="mt-0.5">
            <Checkbox
              checked={checked}
              disabled={locked || !selectable}
              onCheckedChange={(on) => sync.toggleEntries([row.key], on)}
              accessibilityLabel={title}
            />
          </View>
        ) : <View className="w-5" />}
        <Pressable
          onPress={() => setOpen((value) => !value)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityHint={open ? t('configSync.hideValue') : t('configSync.showValue')}
          className="min-w-0 flex-1 flex-row items-start gap-2"
        >
          <View className="min-w-0 flex-1 gap-1">
            <Text numberOfLines={2}>{title}</Text>
            <View className="flex-row">
              {result
                ? <Tag tone={result.ok ? 'success' : 'danger'}>{result.ok ? t('configSync.result.ok') : t('configSync.result.failed')}</Tag>
                : <Tag tone={STATUS_TONES[row.status]}>{t(`configSync.status.${row.status}`)}</Tag>}
            </View>
          </View>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} className="mt-0.5 text-muted" />
        </Pressable>
      </View>
      {notes.length || (result && !result.ok) ? (
        <View className="gap-0.5 ps-8">
          {notes.map((note) => (
            <Text key={note.text} size="sm" className={note.tone === 'warning' ? 'text-warning' : 'text-muted'}>{note.text}</Text>
          ))}
          {result && !result.ok ? <Text size="sm" className="text-destructive">{result.error}</Text> : null}
        </View>
      ) : null}
      {open ? (
        <View className="gap-2 ps-8">
          <ValuePane name={names.source} item={row.source} />
          <ValuePane name={names.target} item={row.target} />
        </View>
      ) : null}
    </View>
  );
});

/** What one side holds for a row, redacted; or a line saying it has none. */
function ValuePane({ name, item }: { name: string; item?: ConfigSyncItem }) {
  const t = useT();
  const text = useMemo(() => (item ? configSyncItemText(item) : ''), [item]);
  return (
    <View className="overflow-hidden rounded-xl border border-border bg-background">
      <Text size="xs" numberOfLines={1} className="border-b border-border px-3 py-1.5 text-muted">{name}</Text>
      {!item ? (
        <Text size="sm" className="px-3 py-2 text-muted">{t('configSync.notOnBackend', { name })}</Text>
      ) : text ? (
        // Wrapped, not scrolled sideways; long values are capped by the row's own height.
        <Text size="xs" selectable numberOfLines={40} className="px-3 py-2 font-mono">{text}</Text>
      ) : (
        <Text size="sm" className="px-3 py-2 text-muted">{t('configSync.emptyValue')}</Text>
      )}
    </View>
  );
}
