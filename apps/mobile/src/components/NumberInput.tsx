import { useRef, type ComponentRef } from 'react';
import { Platform, StyleSheet, TextInput, type TextInputProps } from 'react-native';

/**
 * A numeric field, centred unless its style says otherwise. Tapping it selects what is there, so
 * typing replaces it.
 *
 * - The selection is made here, not with selectTextOnFocus: on Android that one selects once more at
 *   the next layout, which comes with the first digit typed into an empty field, and the second digit
 *   then replaces the first. This one is dropped when something has been typed already.
 * - Android lays a centred one-line field out far wider than it is, takes it for something that
 *   scrolls sideways, and keeps every swipe that starts on it, so the screen does not scroll. A
 *   multi-line field has its real width; the number keyboard cannot enter a line break.
 */
export function NumberInput({ style, value, onFocus, ...props }: TextInputProps) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <TextInput
      ref={input}
      keyboardType="decimal-pad"
      multiline={Platform.OS === 'android'}
      numberOfLines={1}
      submitBehavior="blurAndSubmit"
      {...props}
      value={value}
      onFocus={(e) => {
        if (value) input.current?.setSelection(0, value.length);
        onFocus?.(e);
      }}
      style={[styles.input, style]}
    />
  );
}

const styles = StyleSheet.create({
  input: { textAlign: 'center', textAlignVertical: 'center', fontVariant: ['tabular-nums'], paddingVertical: 0 },
});
