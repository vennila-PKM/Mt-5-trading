import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/theme/colors';

interface Props<T extends string> {
  options: { id: T; label: string }[];
  value: { by: T; reversed: boolean };
  onChange(value: { by: T; reversed: boolean }): void;
}

/** What a list is sorted by; choosing the same again turns the order round. */
export function SortBar<T extends string>({ options, value, onChange }: Props<T>) {
  const c = usePalette();
  return (
    <View style={styles.row}>
      {options.map((o) => {
        const on = o.id === value.by;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="button"
            accessibilityLabel={`Sort by ${o.label}`}
            accessibilityState={{ selected: on }}
            hitSlop={6}
            onPress={() => onChange({ by: o.id, reversed: on ? !value.reversed : false })}
            style={styles.option}
          >
            <Text style={[styles.text, { color: on ? c.accent : c.textMuted }]}>{o.label}</Text>
            <Ionicons name={value.reversed ? 'arrow-up' : 'arrow-down'} size={13} color={on ? c.accent : 'transparent'} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 4 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4 },
  text: { fontSize: 13, fontWeight: '600' },
});
