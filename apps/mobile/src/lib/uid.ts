/** A short id, unique on this phone: for indicators and drawings the trader adds. */
export function newUid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
