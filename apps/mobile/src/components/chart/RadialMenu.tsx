import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconName } from '@/components/Sheet';
import { usePalette } from '@/theme/colors';

export interface RadialItem {
  label: string;
  icon?: IconName;
  /** Shown in place of an icon. */
  text?: string;
  onPress(): void;
}

const RADIUS = 76;
const ITEM = 52;

interface Props {
  at: { x: number; y: number };
  /** Size of the area the menu must stay inside. */
  area: { width: number; height: number };
  items: RadialItem[];
  onClose(): void;
}

/** Chart commands in a ring around the place that was tapped. */
export function RadialMenu({ at, area, items, onClose }: Props) {
  const c = usePalette();
  const reach = RADIUS + ITEM / 2 + 6;
  const keep = (v: number, size: number) => (size < reach * 2 ? size / 2 : Math.min(size - reach, Math.max(reach, v)));
  const cx = keep(at.x, area.width);
  const cy = keep(at.y, area.height);
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={onClose} />
      <View
        pointerEvents="none"
        style={[styles.disc, { left: cx - reach, top: cy - reach, width: reach * 2, height: reach * 2, borderRadius: reach, backgroundColor: c.surface, borderColor: c.border }]}
      />
      {items.map((item, i) => {
        const angle = (i / items.length) * 2 * Math.PI - Math.PI / 2;
        return (
          <Pressable
            key={item.label}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            onPress={() => {
              onClose();
              item.onPress();
            }}
            style={({ pressed }) => [
              styles.item,
              {
                left: cx + RADIUS * Math.cos(angle) - ITEM / 2,
                top: cy + RADIUS * Math.sin(angle) - ITEM / 2,
                backgroundColor: pressed ? c.surfaceAlt : c.background,
                borderColor: c.border,
              },
            ]}
          >
            {item.icon ? <Ionicons name={item.icon} size={24} color={c.accent} /> : <Text style={[styles.text, { color: c.accent }]}>{item.text}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { position: 'absolute', borderWidth: StyleSheet.hairlineWidth, opacity: 0.85 },
  item: { position: 'absolute', width: ITEM, height: ITEM, borderRadius: ITEM / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 16, fontWeight: '700' },
});
