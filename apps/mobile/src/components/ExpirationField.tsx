import { StyleSheet, Text, View } from 'react-native';
import {
  EXPIRATION_LABELS,
  needsTime,
  pickedToServerTime,
  serverTimeToPicker,
  type Expiration,
} from '@mt5/trading-core';

import { DateField } from '@/components/DateField';
import { Chip, Note } from '@/components/ui';
import { usePalette } from '@/theme/colors';

export interface ExpirationValue {
  kind: Expiration;
  /** Seconds on the trade server's clock, for a time or a day. */
  time?: number;
}

interface Props {
  value: ExpirationValue;
  /** The kinds the broker allows for the symbol. */
  allowed: Expiration[];
  /** The trade server's clock against UTC, in seconds. */
  serverOffset: number | null;
  onChange(value: ExpirationValue): void;
}

const DAY = 24 * 60 * 60;

/** The trade server's clock now, in seconds; undefined when the gateway does not know it. */
export function serverNow(offset: number | null | undefined): number | undefined {
  return offset == null ? undefined : Date.now() / 1000 + offset;
}

/** How long a pending order stays, with the date and time picker when it needs one. */
export function ExpirationField({ value, allowed, serverOffset, onChange }: Props) {
  const c = usePalette();
  const choose = (kind: Expiration) => {
    if (!needsTime(kind)) return onChange({ kind });
    // Starts a day from now, in whole minutes; a "Date" order ends at 00:00 of that day.
    const tomorrow = Math.floor((serverNow(serverOffset ?? 0)! + DAY) / 60) * 60;
    const time = value.time ?? tomorrow;
    onChange({ kind, time: kind === 'specified_day' ? Math.floor(time / DAY) * DAY : time });
  };
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: c.textMuted }]}>Expiration</Text>
      <View style={styles.chips}>
        {allowed.map((kind) => (
          <Chip key={kind} label={EXPIRATION_LABELS[kind]} selected={kind === value.kind} onPress={() => choose(kind)} />
        ))}
      </View>
      {needsTime(value.kind) && value.time !== undefined ? (
        <>
          <View style={styles.date}>
            <DateField
              label={value.kind === 'specified' ? 'Until' : 'Until 00:00 of'}
              mode={value.kind === 'specified' ? 'datetime' : 'date'}
              value={serverTimeToPicker(value.time)}
              onChange={(picked) => onChange({ kind: value.kind, time: pickedToServerTime(picked, value.kind) })}
            />
          </View>
          <Note>On the trade server&apos;s clock.</Note>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { fontSize: 13 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  date: { flexDirection: 'row' },
});
