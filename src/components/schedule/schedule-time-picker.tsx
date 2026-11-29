import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useT } from '../../i18n';
import { formatScheduleTime, MAX_SCHEDULE_DAYS } from '../../session/schedules';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

/** `YYYY-MM-DD HH:MM` typed on the web, where the native picker does not exist. */
function parseTyped(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = new Date(year, month - 1, day, hour, minute);
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * iOS's date picker in wheels: the date, hour and minute turn in place, with
 * nothing that opens on top. The compact and inline styles open their date or
 * time in a popover, which UIKit presents under the dialog's full-window
 * overlay, out of sight and reach. The wheels size themselves (330 pt) and
 * do not narrow to a frame they are given, so the picker spans the dialog's
 * padding (`-mx-5`, which `Dialog`'s body leaves room for: 333 pt on an
 * iPhone 13 mini) and, in a narrower body still, is scaled to fit rather
 * than cut off. Hidden until measured.
 */
function IosPicker({ onChange, timeZoneName, ...rest }: { value: Date; minimumDate: Date; maximumDate: Date; onChange: (at: Date) => void; timeZoneName?: string }) {
  const [room, setRoom] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const scale = size && room ? Math.min(1, room / size.width) : 1;
  return (
    <View className="-mx-5 items-center" onLayout={(event: LayoutChangeEvent) => setRoom(event.nativeEvent.layout.width)}>
      <View style={size ? { width: size.width * scale, height: size.height * scale } : styles.measuring}>
        <View
          style={[styles.natural, { transform: [{ scale }] }]}
          onLayout={(event: LayoutChangeEvent) => {
            const { width, height } = event.nativeEvent.layout;
            setSize((old) => (old && old.width === width && old.height === height ? old : { width, height }));
          }}
        >
          <DateTimePicker
            {...rest}
            mode="datetime"
            display="spinner"
            minuteInterval={5}
            onValueChange={(_event, date) => onChange(date)}
            {...(timeZoneName ? { timeZoneName } : {})}
          />
        </View>
      </View>
    </View>
  );
}

/**
 * When a scheduled conversation sends: the native date and time picker
 * (wheels on iOS, date then time dialogs on Android, typed text on web).
 * With the backend's zone known, the picker shows that zone's wall clock, as
 * the desktop schedules in the backend's time.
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

const styles = StyleSheet.create({
  // Laid out at its own size, scaled from its top left corner.
  natural: { alignSelf: 'flex-start', transformOrigin: 'top left' },
  measuring: { opacity: 0, alignSelf: 'flex-start' },
});
