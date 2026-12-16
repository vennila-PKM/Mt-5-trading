import { Platform, StyleSheet, TextInput, type TextInputProps } from 'react-native';

/**
 * A centred numeric field that lets the list around it scroll. Android lays a centred one-line field
 * out far wider than it is, takes it for something that scrolls sideways, and keeps every swipe that
 * starts on it. A multi-line field has its real width; the number keyboard cannot enter a line break.
 */
export function NumberInput({ style, ...props }: TextInputProps) {
  return (
    <TextInput
      keyboardType="decimal-pad"
      selectTextOnFocus
      multiline={Platform.OS === 'android'}
      numberOfLines={1}
      submitBehavior="blurAndSubmit"
      {...props}
      style={[styles.input, style]}
    />
  );
}

const styles = StyleSheet.create({
  input: { textAlign: 'center', textAlignVertical: 'center', fontVariant: ['tabular-nums'], paddingVertical: 0 },
});
