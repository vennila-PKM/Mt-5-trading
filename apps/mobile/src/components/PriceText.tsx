import { StyleSheet, Text } from 'react-native';
import { splitPrice, type Direction } from '@mt5/trading-core';

import { usePalette } from '@/theme/colors';

interface Props {
  price: number;
  digits: number;
  direction: Direction;
  size?: number;
}

/** A quote with the pip digits enlarged, coloured by the direction of the last move. */
export function PriceText({ price, digits, direction, size = 22 }: Props) {
  const c = usePalette();
  const color = direction === 'up' ? c.up : direction === 'down' ? c.down : c.text;
  const { head, big, tail } = splitPrice(price, digits);
  return (
    <Text style={[styles.base, { color, fontSize: size * 0.68 }]} accessibilityLabel={head + big + tail}>
      {head}
      <Text style={[styles.big, { fontSize: size }]}>{big}</Text>
      {tail ? <Text style={{ fontSize: size * 0.5 }}>{tail}</Text> : null}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: { fontVariant: ['tabular-nums'], fontWeight: '500' },
  big: { fontWeight: '700' },
});
