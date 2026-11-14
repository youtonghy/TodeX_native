import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { useT } from '../../i18n';
import { formatScheduleTime, MAX_SCHEDULE_DAYS } from '../../session/schedules';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';

/** `YYYY-MM-DD HH:MM` typed on the web, where the native picker does not exist. */
function parseTyped(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = new Date(year, month - 1, day, hour, minute);
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * When a scheduled conversation sends: the native date and time picker (one
 * inline picker on iOS, date then time dialogs on Android, typed text on
 * web). With the backend's zone known, the picker shows that zone's wall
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
      <DateTimePicker
        value={value}
        mode="datetime"
        display="inline"
        minimumDate={now}
        maximumDate={max}
        minuteInterval={5}
        onValueChange={(_event, date) => onChange(date)}
        {...zone}
      />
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
        <Text weight="medium" className="flex-1">{formatScheduleTime(value)}</Text>
        <Button size="sm" variant="outline" onPress={() => open('date')}><ButtonText>{t('schedule.pickDate')}</ButtonText></Button>
        <Button size="sm" variant="outline" onPress={() => open('time')}><ButtonText>{t('schedule.pickTime')}</ButtonText></Button>
      </View>
    );
  }
  return (
    <Input>
      <InputField
        value={typed}
        onChangeText={(text) => {
          setTyped(text);
          const at = parseTyped(text);
          if (at) onChange(at);
        }}
        placeholder="2026-12-01 09:00"
        accessibilityLabel={t('schedule.at')}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </Input>
  );
}
