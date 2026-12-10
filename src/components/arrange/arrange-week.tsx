import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useLocale, useT } from '../../i18n';
import {
  ARRANGE_DAYS,
  ARRANGE_DURATIONS,
  DAY_MINUTES,
  SCHEDULE_STEP,
  formatArrangeDuration,
  formatArrangeSlot,
  layoutArrangeDay,
  type ArrangeEntry,
  type ArrangeWeek as ArrangeWeekWindow,
} from '../../session/arrange';
import { Card } from '../card';
import { ChoiceChips } from '../kanban/choice-chips';
import { Dialog } from '../dialog';
import { Icon, iconSource } from '../icon';
import { Notice } from '../notice';
import { Tag } from '../tag';
import { Text } from '../text';

export type ArrangeBoardItem = {
  id: string;
  entry: ArrangeEntry;
  title: string;
  agent?: string;
  detail?: string;
  duration: number;
  at?: number;
  locked?: boolean;
  draft?: boolean;
};

const TIME_AXIS_WIDTH = 46;
const MIN_DAY_WIDTH = 104;
const SLOT_HEIGHT = 24;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const SLOTS = Array.from({ length: 48 }, (_, slot) => slot);
const ALL_AGENTS = '__all__';

const pad2 = (value: number) => String(value).padStart(2, '0');

function dayClock(minutesFromDayStart: number): string {
  const clamped = Math.max(0, Math.min(DAY_MINUTES - 1, minutesFromDayStart));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/**
 * The Schedule page's interactive 7-day calendar board (adapting Desktop's
 * `ScheduleWeek` to mobile/tablet touch): Manual / Auto switch, optional agent
 * filter, "To schedule" cards, 7-day × 30-min grid with tap-to-place &
 * slot/entry dialogs, and per-device task durations.
 */
export function ArrangeWeek({
  items,
  week,
  mode,
  applying,
  note,
  selectedId,
  onSelectId,
  onModeChange,
  onPlace,
  onPickExactTime,
  onDurationChange,
  onSendNow,
  onCancel,
  onOpen,
  onOpenDetail,
}: {
  items: readonly ArrangeBoardItem[];
  week: ArrangeWeekWindow;
  mode: 'manual' | 'auto';
  applying?: boolean;
  note: string;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onModeChange: (mode: 'manual' | 'auto') => void;
  onPlace: (id: string, minutes: number) => void;
  onPickExactTime: (entry: ArrangeEntry) => void;
  onDurationChange: (entry: ArrangeEntry, minutes: number) => void;
  onSendNow: (entry: ArrangeEntry) => void;
  onCancel: (entry: ArrangeEntry) => void;
  onOpen: (entry: ArrangeEntry) => void;
  onOpenDetail?: (entry: ArrangeEntry) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [agentFilter, setAgentFilter] = useState<string>(ALL_AGENTS);
  const [boardWidth, setBoardWidth] = useState(0);
  const [inspectItem, setInspectItem] = useState<ArrangeBoardItem | null>(null);
  const [slotMinutes, setSlotMinutes] = useState<number | null>(null);

  const agents = useMemo(() => [...new Set(items.map((item) => item.agent).filter((value): value is string => Boolean(value)))], [items]);
  const activeFilter = agentFilter !== ALL_AGENTS && agents.includes(agentFilter) ? agentFilter : ALL_AGENTS;
  const visible = useMemo(
    () => (activeFilter === ALL_AGENTS ? items : items.filter((item) => !item.agent || item.agent === activeFilter)),
    [items, activeFilter],
  );

  const waiting = useMemo(() => visible.filter((item) => item.at === undefined), [visible]);
  const placedOnDays = useMemo(() => Array.from({ length: ARRANGE_DAYS }, (_, dayIndex) => {
    const start = dayIndex * DAY_MINUTES;
    const end = start + DAY_MINUTES;
    const dayItems = visible
      .filter((item): item is ArrangeBoardItem & { at: number } => item.at !== undefined && item.at >= start && item.at < end)
      .map((item) => ({ ...item, at: item.at - start }));
    return layoutArrangeDay(dayItems);
  }), [visible]);

  const selectedItem = selectedId ? visible.find((item) => item.id === selectedId) ?? null : null;
  const availableGridWidth = Math.max(0, boardWidth - TIME_AXIS_WIDTH);
  const dayWidth = availableGridWidth > 0 ? Math.max(MIN_DAY_WIDTH, Math.floor(availableGridWidth / ARRANGE_DAYS)) : MIN_DAY_WIDTH;
  const gridHeight = SLOTS.length * SLOT_HEIGHT;
  const durationOptions = ARRANGE_DURATIONS.map((minutes) => ({
    id: String(minutes),
    label: formatArrangeDuration(minutes, locale),
  }));

  const handleSlotPress = (minutes: number) => {
    if (applying || minutes < week.earliest) return;
    if (selectedId) {
      onPlace(selectedId, minutes);
      onSelectId(null);
      return;
    }
    if (waiting.length > 0) setSlotMinutes(minutes);
  };

  return (
    <Card>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
          <Text size="md" className="font-semibold text-foreground">{t('arrange.title')}</Text>
          <Tag>{t('arrange.board.tasks', { count: visible.length })}</Tag>
        </View>
        <Tabs value={mode} onValueChange={(value) => onModeChange(value === 'auto' ? 'auto' : 'manual')} variant="segment">
          <TabsList>
            <TabsTrigger value="manual">{t('arrange.board.manual')}</TabsTrigger>
            <TabsTrigger value="auto">{t('arrange.board.auto')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </View>

      <Text size="xs" className="text-muted">{note}</Text>

      {agents.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="flex-row items-center gap-1.5 py-0.5">
          <Button size="sm" variant={activeFilter === ALL_AGENTS ? 'primary' : 'outline'} onPress={() => setAgentFilter(ALL_AGENTS)}>
            {t('usage.allAgents')}
          </Button>
          {agents.map((agent) => (
            <Button key={agent} size="sm" variant={activeFilter === agent ? 'primary' : 'outline'} onPress={() => setAgentFilter(agent)}>
              {agent}
            </Button>
          ))}
        </ScrollView>
      ) : null}

      {selectedItem ? (
        <Notice status="accent" title={t('arrange.selecting', { title: selectedItem.title })}>
          <View className="flex-row">
            <Button size="sm" variant="outline" onPress={() => onSelectId(null)}>{t('common.cancel')}</Button>
          </View>
        </Notice>
      ) : null}

      <View className="gap-2">
        <View className="flex-row items-center justify-between">
          <Text size="xs" className="font-semibold uppercase tracking-wide text-muted">{t('arrange.board.toSchedule')}</Text>
          <Text size="xs" className="tabular-nums text-muted">{waiting.length}</Text>
        </View>
        {waiting.length === 0 ? (
          <View className="rounded-xl border border-dashed border-border px-3 py-3">
            <Text size="sm" className="text-center text-muted">{t('arrange.board.allScheduled')}</Text>
          </View>
        ) : (
          <View className="gap-2">
            {waiting.map((item) => {
              const selected = selectedId === item.id;
              const subtitle = [item.detail, formatArrangeDuration(item.duration, locale)].filter(Boolean).join(' · ');
              return (
                <View
                  key={item.id}
                  className={`flex-row items-center gap-2 rounded-xl border px-3 py-2 ${selected ? 'border-primary bg-primary/10' : 'border-border bg-background'}`}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${item.title} · ${t('arrange.board.hintPlace')}`}
                    onPress={() => onSelectId(selected ? null : item.id)}
                    className="min-w-0 flex-1 gap-0.5 active:opacity-70"
                  >
                    <View className="flex-row items-center gap-1.5">
                      <Text size="sm" numberOfLines={1} className="shrink font-medium text-foreground">{item.title}</Text>
                      {item.entry.isDraft ? <Tag tone="accent">{t('arrange.detail.statusDraft')}</Tag> : null}
                    </View>
                    <Text size="xs" numberOfLines={1} className="text-muted">{subtitle}</Text>
                  </Pressable>
                  <Button
                    size="icon"
                    variant="ghost"
                    accessibilityLabel={t('arrange.actions', { title: item.title })}
                    icon={iconSource('ellipsis-horizontal')}
                    onPress={() => setInspectItem(item)}
                  />
                </View>
              );
            })}
          </View>
        )}
      </View>

      <View className="overflow-hidden rounded-xl border border-border bg-background" onLayout={(event) => setBoardWidth(event.nativeEvent.layout.width)}>
        <View className="flex-row">
          {/* Sticky left time axis */}
          <View style={{ width: TIME_AXIS_WIDTH }} className="border-r border-border bg-surface/50">
            <View className="h-12 items-center justify-center border-b border-border px-1">
              <Icon name="time-outline" size={14} className="text-muted" />
            </View>
            <View style={{ height: gridHeight }}>
              {HOURS.map((hour) => (
                <View key={hour} style={{ height: SLOT_HEIGHT * 2 }} className="justify-start border-b border-border px-1 pt-0.5">
                  <Text size="xs" className="text-right text-[10px] tabular-nums text-muted">{`${pad2(hour)}:00`}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* Horizontal 7-day grid */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-1">
            <View className="flex-row">
              {week.days.map((day, dayIndex) => {
                const dayLayout = placedOnDays[dayIndex];
                const isToday = dayIndex === 0;
                const showNow = isToday && week.now >= 0 && week.now < DAY_MINUTES;
                const nowTop = (week.now / SCHEDULE_STEP) * SLOT_HEIGHT;
                return (
                  <View key={`${dayIndex}-${day.date}`} style={{ width: dayWidth }} className={dayIndex < ARRANGE_DAYS - 1 ? 'border-r border-border' : ''}>
                    {/* Day header */}
                    <View className={`h-12 items-center justify-center border-b border-border px-1 ${isToday ? 'bg-primary/5' : 'bg-surface/30'}`}>
                      <Text size="xs" numberOfLines={1} className={`font-medium ${isToday ? 'text-primary' : 'text-muted'}`}>{day.name}</Text>
                      <Text size="sm" className={`font-semibold tabular-nums ${isToday ? 'text-primary' : 'text-foreground'}`}>{day.date}</Text>
                    </View>

                    {/* 48 half-hour slots + placed cards */}
                    <View style={{ height: gridHeight }} className="relative">
                      {SLOTS.map((slot) => {
                        const slotTotalMinutes = dayIndex * DAY_MINUTES + slot * SCHEDULE_STEP;
                        const past = slotTotalMinutes < week.earliest;
                        const isHour = slot % 2 === 1;
                        return (
                          <Pressable
                            key={slot}
                            disabled={past || applying}
                            accessibilityRole="button"
                            accessibilityLabel={`${formatArrangeSlot(week, slotTotalMinutes)}${past ? ` (${t('arrange.board.past')})` : ''}`}
                            onPress={() => handleSlotPress(slotTotalMinutes)}
                            style={{ height: SLOT_HEIGHT }}
                            className={`border-b ${isHour ? 'border-border' : 'border-border/40'} ${past ? 'bg-surface/40 opacity-60' : selectedId ? 'active:bg-primary/20' : 'active:bg-surface'}`}
                          />
                        );
                      })}

                      {showNow ? (
                        <View
                          pointerEvents="none"
                          style={{ top: nowTop }}
                          className="absolute right-0 left-0 z-10 flex-row items-center"
                        >
                          <View className="-ml-1 size-2 rounded-full bg-primary" />
                          <View className="h-0.5 flex-1 bg-primary" />
                        </View>
                      ) : null}

                      {dayLayout?.placed.map(({ item, start, end, lane, columns }) => {
                        const top = (start / SCHEDULE_STEP) * SLOT_HEIGHT + 1;
                        const height = Math.max(SLOT_HEIGHT - 2, ((end - start) / SCHEDULE_STEP) * SLOT_HEIGHT - 2);
                        const colWidth = 100 / columns;
                        const leftPct = lane * colWidth;
                        const selected = selectedId === item.id;
                        const styleClass = item.locked
                          ? 'border-border bg-surface opacity-80'
                          : item.draft
                            ? 'border-dashed border-primary bg-primary/15'
                            : selected
                              ? 'border-primary bg-primary/25'
                              : 'border-primary/40 bg-primary/15';
                        return (
                          <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityLabel={`${item.title} · ${dayClock(start)}`}
                            onPress={() => (onOpenDetail && !item.draft ? onOpenDetail(item.entry) : setInspectItem(item))}
                            style={{ top, height, left: `${leftPct}%`, width: `${colWidth}%` }}
                            className="absolute z-20 px-0.5"
                          >
                            <View className={`h-full justify-center overflow-hidden rounded-md border px-1.5 py-0.5 ${styleClass}`}>
                              <Text size="xs" numberOfLines={height >= 42 ? 2 : 1} className="text-[11px] leading-tight font-medium text-foreground">
                                {item.title}
                              </Text>
                              {height >= 38 ? (
                                <Text size="xs" numberOfLines={1} className="text-[10px] leading-tight text-muted">
                                  {dayClock(start)}
                                </Text>
                              ) : null}
                            </View>
                          </Pressable>
                        );
                      })}

                      {dayLayout?.overflow.map(({ start, count }) => (
                        <View
                          key={`overflow-${start}`}
                          pointerEvents="none"
                          style={{ top: (start / SCHEDULE_STEP) * SLOT_HEIGHT + 2, right: 2 }}
                          className="absolute z-30 rounded bg-surface px-1 py-0.5 border border-border"
                        >
                          <Text size="xs" className="text-[10px] font-medium text-muted">{t('arrange.board.more', { count })}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>

      {/* Entry details, duration & rescheduling dialog */}
      <Dialog
        isOpen={inspectItem !== null}
        onClose={() => setInspectItem(null)}
        title={inspectItem?.title ?? ''}
        description={inspectItem
          ? [
            inspectItem.detail,
            inspectItem.agent,
            inspectItem.at !== undefined ? formatArrangeSlot(week, inspectItem.at) : t('arrange.board.notScheduled'),
          ].filter(Boolean).join(' · ')
          : undefined}
        actions={<Button size="sm" variant="ghost" onPress={() => setInspectItem(null)}>{t('common.close')}</Button>}
      >
        {inspectItem ? (
          <View className="gap-4">
            <Text size="xs" className="text-muted">
              {inspectItem.locked
                ? t('arrange.board.hintLocked')
                : inspectItem.at !== undefined
                  ? t('arrange.board.hintMove')
                  : t('arrange.board.hintPlace')}
            </Text>
            <View className="gap-1.5">
              <Text size="xs" className="font-medium text-muted">{t('arrange.duration')}</Text>
              <ChoiceChips
                label={t('arrange.duration')}
                value={String(inspectItem.duration)}
                options={durationOptions}
                onChange={(value) => {
                  const nextDuration = Number(value);
                  onDurationChange(inspectItem.entry, nextDuration);
                  setInspectItem({ ...inspectItem, duration: nextDuration });
                }}
              />
            </View>
            <View className="gap-2">
              {onOpenDetail && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="primary"
                  startIcon={iconSource('create-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onOpenDetail(target);
                  }}
                >
                  {t('arrange.detail.edit')}
                </Button>
              ) : null}
              {!inspectItem.locked ? (
                <Button
                  size="sm"
                  variant="secondary"
                  startIcon={iconSource('calendar-outline')}
                  onPress={() => {
                    onSelectId(inspectItem.id);
                    setInspectItem(null);
                  }}
                >
                  {t('arrange.pickOnGrid')}
                </Button>
              ) : null}
              {!inspectItem.locked && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={iconSource('time-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onPickExactTime(target);
                  }}
                >
                  {t('arrange.pickExactTime')}
                </Button>
              ) : null}
              {inspectItem.entry.kind === 'conversation' && !inspectItem.entry.interrupted && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="secondary"
                  startIcon={iconSource('play-circle-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onSendNow(target);
                  }}
                >
                  {t('schedule.sendNow')}
                </Button>
              ) : null}
              {inspectItem.entry.conversation ? (
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={iconSource('open-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onOpen(target);
                  }}
                >
                  {t('arrange.open')}
                </Button>
              ) : null}
              {!inspectItem.draft && (inspectItem.entry.kind === 'conversation' || inspectItem.entry.kind === 'legacy') ? (
                <Button
                  size="sm"
                  variant="ghost"
                  startIcon={iconSource('close')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onCancel(target);
                  }}
                >
                  {t('schedule.cancel')}
                </Button>
              ) : null}
            </View>
          </View>
        ) : null}
      </Dialog>

      {/* Pick a waiting task to place into the tapped slot */}
      <Dialog
        isOpen={slotMinutes !== null}
        onClose={() => setSlotMinutes(null)}
        title={slotMinutes !== null ? t('arrange.slotPickerTitle', { place: formatArrangeSlot(week, slotMinutes) }) : ''}
        actions={<Button size="sm" variant="ghost" onPress={() => setSlotMinutes(null)}>{t('common.cancel')}</Button>}
      >
        <View className="gap-2">
          {waiting.map((item) => (
            <Button
              key={item.id}
              variant="outline"
              size="sm"
              onPress={() => {
                const targetMinutes = slotMinutes;
                setSlotMinutes(null);
                if (targetMinutes !== null) onPlace(item.id, targetMinutes);
              }}
            >
              {item.title}
            </Button>
          ))}
        </View>
      </Dialog>
    </Card>
  );
}
