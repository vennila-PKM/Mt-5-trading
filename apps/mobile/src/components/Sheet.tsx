import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePalette } from '@/theme/colors';

export type IconName = ComponentProps<typeof Ionicons>['name'];

interface SheetProps {
  visible: boolean;
  onClose(): void;
  title: string;
  subtitle?: string;
  /** Shown left of the title, to go back one step inside the sheet. */
  onBack?: () => void;
  /** Shown at the end of the title line. */
  right?: ReactNode;
  children: ReactNode;
}

/** A panel that slides up from the bottom; tapping outside it, or going back, closes it. */
export function Sheet({ visible, onClose, title, subtitle, onBack, right, children }: SheetProps) {
  const c = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onBack ?? onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <Pressable accessibilityLabel="Close" style={styles.backdrop} onPress={onClose} />
        <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: c.background, borderColor: c.border, paddingBottom: insets.bottom }]}>
          <View style={[styles.header, { borderBottomColor: c.border }]}>
            {onBack ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={onBack}>
                <Ionicons name="arrow-back" size={22} color={c.text} />
              </Pressable>
            ) : null}
            <View style={styles.titles}>
              <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={[styles.subtitle, { color: c.textMuted }]} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {right}
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.body}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface SheetAction {
  label: string;
  icon?: IconName;
  detail?: string;
  destructive?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onPress(): void;
}

export interface SheetMenu {
  title: string;
  subtitle?: string;
  actions: SheetAction[];
}

/** What can be done with something, as a list in a sheet. Choosing closes it. */
export function ActionSheet({ menu, onClose }: { menu: SheetMenu | null; onClose(): void }) {
  const c = usePalette();
  if (!menu) return null;
  return (
    <Sheet visible onClose={onClose} title={menu.title} subtitle={menu.subtitle}>
      {menu.actions.map((a) => {
        const color = a.disabled ? c.textMuted : a.destructive ? c.down : c.text;
        return (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            accessibilityState={{ disabled: a.disabled, selected: a.selected }}
            disabled={a.disabled}
            onPress={() => {
              onClose();
              a.onPress();
            }}
            style={({ pressed }) => [styles.action, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
          >
            {a.icon ? <Ionicons name={a.icon} size={22} color={a.disabled || a.destructive ? color : c.accent} /> : null}
            <View style={styles.titles}>
              <Text style={[styles.actionLabel, { color }]}>{a.label}</Text>
              {a.detail ? <Text style={[styles.subtitle, { color: c.textMuted }]}>{a.detail}</Text> : null}
            </View>
            {a.selected ? <Ionicons name="checkmark" size={20} color={c.accent} /> : null}
          </Pressable>
        );
      })}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#00000073' },
  sheet: { maxHeight: '82%', borderTopLeftRadius: 14, borderTopRightRadius: 14, borderTopWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  titles: { flex: 1, gap: 2 },
  title: { fontSize: 17, fontWeight: '700' },
  subtitle: { fontSize: 13 },
  body: { flexGrow: 0 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, minHeight: 52, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  actionLabel: { fontSize: 16 },
});
