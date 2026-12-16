import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

interface Props extends TextInputProps {
  /** The box around the field: its size, border and background. */
  boxStyle?: StyleProp<ViewStyle>;
}

/**
 * A centred numeric field that lets the list around it scroll. Android takes a centred one-line field
 * for something that scrolls sideways and keeps every swipe that starts on it, so the field only gets
 * touches while it is being edited; until then a tap on the box starts editing.
 */
export function NumberInput({ boxStyle, style, onFocus, onBlur, ...props }: Props) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [editing, setEditing] = useState(false);
  return (
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={boxStyle}>
      {/* Not collapsable: otherwise this view comes and goes with pointerEvents, the field is attached
          anew when editing starts, and Android gives the focus to the first field of the screen. */}
      <View collapsable={false} pointerEvents={editing ? 'auto' : 'none'} style={styles.fill}>
        <TextInput
          ref={input}
          keyboardType="decimal-pad"
          selectTextOnFocus
          {...props}
          onFocus={(e) => {
            setEditing(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setEditing(false);
            onBlur?.(e);
          }}
          style={[styles.input, style]}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  input: { flexGrow: 1, textAlign: 'center', fontVariant: ['tabular-nums'], paddingVertical: 4 },
});
