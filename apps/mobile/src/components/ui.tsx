import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

import { usePalette } from '@/theme/colors';

export function SectionHeader({ title }: { title: string }) {
  const c = usePalette();
  return <Text style={[styles.sectionHeader, { color: c.textMuted }]}>{title.toUpperCase()}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  const c = usePalette();
  return <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>{children}</View>;
}

interface ListRowProps {
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  disabled?: boolean;
  right?: ReactNode;
}

export function ListRow({ title, subtitle, value, onPress, disabled, right }: ListRowProps) {
  const c = usePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: disabled ? c.textMuted : c.text }]}>{title}</Text>
        {subtitle ? <Text style={[styles.rowSubtitle, { color: c.textMuted }]}>{subtitle}</Text> : null}
      </View>
      {value ? <Text style={[styles.rowValue, { color: c.textMuted }]}>{value}</Text> : null}
      {right}
    </Pressable>
  );
}

export function KeyValue({ label, value }: { label: string; value: string }) {
  const c = usePalette();
  return (
    <View style={styles.kv}>
      <Text style={[styles.kvLabel, { color: c.textMuted }]}>{label}</Text>
      <Text style={[styles.kvValue, { color: c.text }]}>{value}</Text>
    </View>
  );
}

interface ButtonProps {
  title: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}

export function Button({ title, onPress, busy, disabled, variant = 'primary' }: ButtonProps) {
  const c = usePalette();
  const bg = variant === 'primary' ? c.accent : 'transparent';
  const fg = variant === 'primary' ? '#FFFFFF' : variant === 'danger' ? c.down : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: variant === 'primary' ? bg : c.border, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, ...input }: TextInputProps & { label: string }) {
  const c = usePalette();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: c.textMuted }]}>{label}</Text>
      <TextInput
        placeholderTextColor={c.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        {...input}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
      />
    </View>
  );
}

export function ErrorText({ message }: { message: string | null }) {
  const c = usePalette();
  if (!message) return null;
  return <Text style={[styles.error, { color: c.down }]}>{message}</Text>;
}

export function Note({ children }: { children: ReactNode }) {
  const c = usePalette();
  return <Text style={[styles.note, { color: c.textMuted }]}>{children}</Text>;
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'warning' | 'accent' }) {
  const c = usePalette();
  const color = tone === 'warning' ? c.warning : tone === 'accent' ? c.accent : c.textMuted;
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Text style={[styles.badgeText, { color }]}>{label}</Text>
    </View>
  );
}

/** A selectable pill, for filters and order types. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, { borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.accent : 'transparent' }]}
    >
      <Text style={[styles.chipText, { color: selected ? '#FFFFFF' : c.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Equal-width tabs inside a screen, e.g. Positions / Orders / Deals. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  const c = usePalette();
  return (
    <View style={[styles.segmented, { borderColor: c.border, backgroundColor: c.surface }]}>
      {options.map((o) => {
        const selected = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.id)}
            style={[styles.segment, selected ? { backgroundColor: c.accent } : null]}
          >
            <Text style={[styles.segmentText, { color: selected ? '#FFFFFF' : c.text }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function EmptyState({ title, message, action }: { title: string; message: string; action?: ReactNode }) {
  const c = usePalette();
  return (
    <View style={styles.empty}>
      <Text style={[styles.emptyTitle, { color: c.text }]}>{title}</Text>
      <Text style={[styles.emptyMessage, { color: c.textMuted }]}>{message}</Text>
      {action}
    </View>
  );
}

/** A setting with an on / off switch. */
export function SwitchRow(props: { title: string; subtitle?: string; value: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  const c = usePalette();
  return (
    <View style={[styles.switchRow, { borderBottomColor: c.border }]}>
      <View style={styles.switchText}>
        <Text style={[styles.rowTitle, { color: props.disabled ? c.textMuted : c.text }]}>{props.title}</Text>
        {props.subtitle ? <Text style={[styles.rowSubtitle, { color: c.textMuted }]}>{props.subtitle}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={props.title}
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onChange}
        trackColor={{ true: c.accent, false: c.border }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  switchText: { flex: 1, gap: 2 },
  sectionHeader: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 6 },
  card: { marginHorizontal: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 14, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16 },
  rowSubtitle: { fontSize: 13 },
  rowValue: { fontSize: 14 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  kvLabel: { fontSize: 14 },
  kvValue: { fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '500' },
  button: { minHeight: 46, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  fieldLabel: { fontSize: 13 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  error: { fontSize: 14 },
  note: { fontSize: 13, lineHeight: 19 },
  badge: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, alignSelf: 'flex-start' },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4 },
  empty: { padding: 32, gap: 10, alignItems: 'center' },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 14 },
  segmented: { flexDirection: 'row', borderWidth: 1, borderRadius: 8, padding: 2, marginHorizontal: 16 },
  segment: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 6 },
  segmentText: { fontSize: 14, fontWeight: '600' },
  emptyTitle: { fontSize: 18, fontWeight: '600' },
  emptyMessage: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
});
