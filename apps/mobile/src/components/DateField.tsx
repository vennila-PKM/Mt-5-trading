import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/theme/colors';

interface Props {
  label: string;
  value: Date;
  onChange(date: Date): void;
  maximumDate?: Date;
  /** `datetime` asks for the time as well. */
  mode?: 'date' | 'datetime';
}

function formatDate(d: Date, withTime: boolean): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

/** A date, or a date and time, chosen with the platform's picker (dialogs on Android, inline on iOS). */
export function DateField({ label, value, onChange, maximumDate, mode = 'date' }: Props) {
  const c = usePalette();

  if (Platform.OS === 'ios') {
    return (
      <View style={styles.field}>
        <Text style={[styles.label, { color: c.textMuted }]}>{label}</Text>
        <DateTimePicker
          value={value}
          mode={mode}
          display="compact"
          maximumDate={maximumDate}
          onChange={(event, date) => event.type === 'set' && date && onChange(date)}
        />
      </View>
    );
  }

  const open = () =>
    DateTimePickerAndroid.open({
      value,
      mode: 'date',
      maximumDate,
      onChange: (event, date) => {
        if (event.type !== 'set' || !date) return;
        if (mode === 'date') {
          onChange(date);
          return;
        }
        // Android has no picker for both: the time is asked for after the date.
        DateTimePickerAndroid.open({
          value: date,
          mode: 'time',
          is24Hour: true,
          onChange: (timeEvent, time) => {
            if (timeEvent.type === 'set' && time) onChange(time);
          },
        });
      },
    });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${formatDate(value, mode === 'datetime')}`}
      onPress={open}
      style={({ pressed }) => [styles.field, styles.box, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
    >
      <Text style={[styles.label, { color: c.textMuted }]}>{label}</Text>
      <Text style={[styles.value, { color: c.text }]}>{formatDate(value, mode === 'datetime')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, gap: 2 },
  box: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  label: { fontSize: 12 },
  value: { fontSize: 16, fontVariant: ['tabular-nums'] },
});
