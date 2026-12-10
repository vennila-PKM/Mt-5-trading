import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/theme/colors';

interface Props {
  label: string;
  value: Date;
  onChange(date: Date): void;
  maximumDate?: Date;
}

function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}

/** A date chosen with the platform's date picker (a dialog on Android, inline on iOS). */
export function DateField({ label, value, onChange, maximumDate }: Props) {
  const c = usePalette();

  if (Platform.OS === 'ios') {
    return (
      <View style={styles.field}>
        <Text style={[styles.label, { color: c.textMuted }]}>{label}</Text>
        <DateTimePicker
          value={value}
          mode="date"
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
        if (event.type === 'set' && date) onChange(date);
      },
    });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${formatDate(value)}`}
      onPress={open}
      style={({ pressed }) => [styles.field, styles.box, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
    >
      <Text style={[styles.label, { color: c.textMuted }]}>{label}</Text>
      <Text style={[styles.value, { color: c.text }]}>{formatDate(value)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, gap: 2 },
  box: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  label: { fontSize: 12 },
  value: { fontSize: 16, fontVariant: ['tabular-nums'] },
});
