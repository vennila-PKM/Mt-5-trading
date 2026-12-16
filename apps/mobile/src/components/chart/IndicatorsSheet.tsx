import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  APPLIED_PRICE_LABELS,
  checkParam,
  INDICATOR_GROUP_LABELS,
  indicatorDef,
  indicatorLabel,
  INDICATORS,
  LINE_COLORS,
  MA_METHOD_LABELS,
  MAX_INDICATORS,
  newIndicator,
  parseDecimal,
  type IndicatorGroup,
  type IndicatorInstance,
} from '@mt5/trading-core';

import { NumberInput } from '@/components/NumberInput';
import { Sheet } from '@/components/Sheet';
import { Button, Chip, ListRow, SectionHeader } from '@/components/ui';
import { newUid } from '@/lib/uid';
import { usePalette } from '@/theme/colors';

const GROUPS = Object.keys(INDICATOR_GROUP_LABELS) as IndicatorGroup[];

type Step = { step: 'list' } | { step: 'pick' } | { step: 'edit'; item: IndicatorInstance; isNew: boolean };

interface Props {
  list: IndicatorInstance[];
  onChange(list: IndicatorInstance[]): void;
  onClose(): void;
}

/** The indicators on the chart: add, hide, edit and delete them. Mounted only while open. */
export function IndicatorsSheet({ list, onChange, onClose }: Props) {
  const c = usePalette();
  const [at, setAt] = useState<Step>({ step: 'list' });

  if (at.step === 'pick') {
    return (
      <Sheet visible onClose={onClose} title="Add indicator" onBack={() => setAt({ step: 'list' })}>
        {GROUPS.map((group) => (
          <View key={group}>
            <SectionHeader title={INDICATOR_GROUP_LABELS[group]} />
            {INDICATORS.filter((d) => d.group === group).map((d) => (
              <ListRow
                key={d.id}
                title={d.name}
                onPress={() => setAt({ step: 'edit', item: newIndicator(d.id, newUid()), isNew: true })}
                right={<Ionicons name="chevron-forward" size={18} color={c.textMuted} />}
              />
            ))}
          </View>
        ))}
      </Sheet>
    );
  }

  if (at.step === 'edit') {
    const { item, isNew } = at;
    return (
      <Sheet
        visible
        onClose={onClose}
        title={indicatorDef(item.type)?.name ?? item.type}
        onBack={() => setAt({ step: isNew ? 'pick' : 'list' })}
      >
        <IndicatorForm
          key={item.uid}
          item={item}
          isNew={isNew}
          onSave={(next) => {
            onChange(isNew ? [...list, next] : list.map((i) => (i.uid === next.uid ? next : i)));
            if (isNew) onClose();
            else setAt({ step: 'list' });
          }}
        />
      </Sheet>
    );
  }

  const full = list.length >= MAX_INDICATORS;
  return (
    <Sheet
      visible
      onClose={onClose}
      title="Indicators"
      subtitle={list.length ? `${list.length} on the chart, for every symbol` : undefined}
      right={
        <Pressable accessibilityRole="button" accessibilityLabel="Add indicator" hitSlop={10} disabled={full} onPress={() => setAt({ step: 'pick' })}>
          <Ionicons name="add" size={28} color={full ? c.textMuted : c.accent} />
        </Pressable>
      }
    >
      {list.map((item) => (
        <View key={item.uid} style={[styles.row, { borderBottomColor: c.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Edit ${indicatorLabel(item)}`}
            onPress={() => setAt({ step: 'edit', item, isNew: false })}
            style={styles.name}
          >
            <View style={[styles.dot, { backgroundColor: item.colors[0] ?? c.textMuted }]} />
            <View style={styles.flex}>
              <Text style={[styles.title, { color: item.hidden ? c.textMuted : c.text }]} numberOfLines={1}>
                {indicatorLabel(item)}
              </Text>
              <Text style={[styles.sub, { color: c.textMuted }]} numberOfLines={1}>
                {indicatorDef(item.type)?.name}
              </Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.hidden ? 'Show' : 'Hide'} ${indicatorLabel(item)}`}
            hitSlop={8}
            onPress={() => onChange(list.map((i) => (i.uid === item.uid ? { ...i, hidden: !i.hidden } : i)))}
          >
            <Ionicons name={item.hidden ? 'eye-off-outline' : 'eye-outline'} size={24} color={item.hidden ? c.textMuted : c.accent} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Delete ${indicatorLabel(item)}`}
            hitSlop={8}
            onPress={() => onChange(list.filter((i) => i.uid !== item.uid))}
          >
            <Ionicons name="trash-outline" size={22} color={c.down} />
          </Pressable>
        </View>
      ))}
      {list.length === 0 ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: c.textMuted }]}>No indicators on the chart.</Text>
          <Button title="Add indicator" onPress={() => setAt({ step: 'pick' })} />
        </View>
      ) : null}
      {full ? <Text style={[styles.emptyText, styles.pad, { color: c.textMuted }]}>{MAX_INDICATORS} is the most a chart can have.</Text> : null}
    </Sheet>
  );
}

function IndicatorForm({ item, isNew, onSave }: { item: IndicatorInstance; isNew: boolean; onSave(item: IndicatorInstance): void }) {
  const c = usePalette();
  const def = indicatorDef(item.type)!;
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(def.params.map((p) => [p.key, String(item.params[p.key] ?? p.default)])),
  );
  const [colors, setColors] = useState(item.colors);

  const values = def.params.map((p) => {
    const text = texts[p.key] ?? '';
    return { param: p, value: checkParam(p, p.kind === 'number' ? numberOf(text) : text) };
  });
  const valid = values.every((v) => v.value !== null);

  return (
    <View style={styles.form}>
      {values.map(({ param: p, value }) => (
        <View key={p.key} style={styles.field}>
          <Text style={[styles.sub, { color: c.textMuted }]}>{p.label}</Text>
          {p.kind === 'number' ? (
            <>
              <NumberInput
                accessibilityLabel={p.label}
                value={texts[p.key]}
                onChangeText={(text) => setTexts((t) => ({ ...t, [p.key]: text }))}
                keyboardType={p.min < 0 ? 'numbers-and-punctuation' : 'decimal-pad'}
                style={[styles.input, { color: c.text, backgroundColor: c.surface, borderColor: value === null ? c.down : c.border }]}
              />
              {value === null ? (
                <Text style={[styles.sub, { color: c.down }]}>
                  {p.integer ? 'A whole number' : 'A number'} from {p.min} to {p.max}.
                </Text>
              ) : null}
            </>
          ) : (
            <View style={styles.chips}>
              {Object.entries(p.kind === 'method' ? MA_METHOD_LABELS : APPLIED_PRICE_LABELS).map(([id, label]) => (
                <Chip key={id} label={label} selected={texts[p.key] === id} onPress={() => setTexts((t) => ({ ...t, [p.key]: id }))} />
              ))}
            </View>
          )}
        </View>
      ))}
      {def.colors.map((color, i) => (
        <View key={color.label} style={styles.field}>
          <Text style={[styles.sub, { color: c.textMuted }]}>{color.label}</Text>
          <ColorPicker value={colors[i] ?? color.default} onChange={(next) => setColors((list) => list.map((v, k) => (k === i ? next : v)))} />
        </View>
      ))}
      <Button
        title={isNew ? 'Add to chart' : 'Save'}
        disabled={!valid}
        onPress={() => onSave({ ...item, params: Object.fromEntries(values.map((v) => [v.param.key, v.value!])), colors })}
      />
    </View>
  );
}

/** What was typed; "-" in front is allowed, for shifts to the left. */
function numberOf(text: string): number | undefined {
  const t = text.trim();
  const value = parseDecimal(t.replace(/^-/, ''));
  return value !== undefined && t.startsWith('-') ? -value : value;
}

export function ColorPicker({ value, onChange }: { value: string; onChange(color: string): void }) {
  const c = usePalette();
  const choices = LINE_COLORS.includes(value) ? LINE_COLORS : [value, ...LINE_COLORS];
  return (
    <View style={styles.chips}>
      {choices.map((color) => (
        <Pressable
          key={color}
          accessibilityRole="button"
          accessibilityLabel={`Colour ${color}`}
          accessibilityState={{ selected: color === value }}
          hitSlop={4}
          onPress={() => onChange(color)}
          style={[styles.swatch, { backgroundColor: color, borderColor: color === value ? c.text : 'transparent' }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  title: { fontSize: 16 },
  sub: { fontSize: 13 },
  empty: { padding: 24, gap: 16 },
  emptyText: { fontSize: 14, textAlign: 'center' },
  pad: { padding: 16 },
  form: { padding: 16, gap: 16 },
  field: { gap: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 16, textAlign: 'left' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 3 },
});
