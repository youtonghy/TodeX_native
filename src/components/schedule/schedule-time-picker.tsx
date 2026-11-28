import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, View, type LayoutChangeEvent } from 'react-native';
import { useT } from '../../i18n';
import { formatScheduleTime, MAX_SCHEDULE_DAYS } from '../../session/schedules';
import { Button } from '../beui/beui/components/button';
import { Text } from '../text';
import { Input } from '../beui/beui/components/input';

/** `YYYY-MM-DD HH:MM` typed on the web, where the native picker does not exist. */
function parseTyped(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = new Date(year, month - 1, day, hour, minute);
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * iOS's inline calendar sizes itself (wider with a larger text size) and
 * does not shrink to its parent, so on a narrow phone such as the iPhone 13
 * mini its last weekday columns are cut off. Measure it against the room it
 * has and fall back to the compact date and time buttons when it overflows;
 * hidden until measured, so the cut-off calendar never shows.
 */
function IosPicker(props: { value: Date; minimumDate: Date; maximumDate: Date; onChange: (at: Date) => void; timeZoneName?: string }) {
  const [room, setRoom] = useState<number | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  const measured = room !== null && width !== null;
  const inline = !measured || width <= room;
  const { onChange, timeZoneName, ...rest } = props;
  return (
    <View onLayout={(event: LayoutChangeEvent) => setRoom(event.nativeEvent.layout.width)} style={{ opacity: measured ? 1 : 0 }}>
      {inline ? (
        <View style={{ alignSelf: 'flex-start' }} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
          <DateTimePicker
            {...rest}
            mode="datetime"
            display="inline"
            minuteInterval={5}
            onValueChange={(_event, date) => onChange(date)}
            {...(timeZoneName ? { timeZoneName } : {})}
          />
        </View>
      ) : (
        <DateTimePicker
          {...rest}
          mode="datetime"
          display="compact"
          minuteInterval={5}
          onValueChange={(_event, date) => onChange(date)}
          style={{ alignSelf: 'flex-start' }}
          {...(timeZoneName ? { timeZoneName } : {})}
        />
      )}
    </View>
  );
}

/**
 * When a scheduled conversation sends: the native date and time picker (one
 * inline picker on iOS, or compact buttons where it does not fit; date then
 * time dialogs on Android, typed text on web). With the backend's zone known, the picker shows that zone's wall
 * clock, as the desktop schedules in the backend's time.
 */
export function ScheduleTimePicker({ value, onChange, timeZoneName }: { value: Date; onChange: (at: Date) => void; timeZoneName?: string }) {
  const t = useT();
  const now = new Date();
  const max = new Date(now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000);
  const [typed, setTyped] = useState(() => formatScheduleTime(value));
  const zone = timeZoneName ? { timeZoneName } : {};

  if (Platform.OS === 'ios') {
    return (
      <IosPicker value={value} minimumDate={now} maximumDate={max} onChange={onChange} timeZoneName={timeZoneName} />
    );
  }
  if (Platform.OS === 'android') {
    const open = (mode: 'date' | 'time') => DateTimePickerAndroid.open({
      value,
      mode,
      is24Hour: true,
      minimumDate: mode === 'date' ? now : undefined,
      maximumDate: mode === 'date' ? max : undefined,
      onValueChange: (_event, date) => onChange(date),
      ...zone,
    });
    return (
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 font-medium">{formatScheduleTime(value)}</Text>
        <Button size="sm" variant="outline" onPress={() => open('date')}>{t('schedule.pickDate')}</Button>
        <Button size="sm" variant="outline" onPress={() => open('time')}>{t('schedule.pickTime')}</Button>
      </View>
    );
  }
  return (
    <Input value={typed} onChangeText={(text) => {
          setTyped(text);
          const at = parseTyped(text);
          if (at) onChange(at);
        }} placeholder="2026-12-01 09:00" accessibilityLabel={t('schedule.at')} autoCapitalize="none" autoCorrect={false} />
  );
}
