import { useColorScheme } from 'react-native';

/**
 * Original palette for this app. It follows the conventions traders expect from desktop and
 * mobile trading terminals (blue for rising / buy, red for falling / sell, dense neutral
 * surfaces) without reusing any vendor's brand assets.
 */
export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  /** Price up / buy side. */
  up: string;
  /** Price down / sell side. */
  down: string;
  warning: string;
  tabBar: string;
  tabInactive: string;
}

const light: Palette = {
  background: '#FFFFFF',
  surface: '#F4F6F9',
  surfaceAlt: '#E9EDF2',
  border: '#D8DEE6',
  text: '#111827',
  textMuted: '#6B7280',
  accent: '#1E6FD9',
  up: '#1E6FD9',
  down: '#D7263D',
  warning: '#B45309',
  tabBar: '#FFFFFF',
  tabInactive: '#8A94A6',
};

const dark: Palette = {
  background: '#0B1220',
  surface: '#121A2B',
  surfaceAlt: '#1A2438',
  border: '#24314A',
  text: '#E6EAF2',
  textMuted: '#8A94A6',
  accent: '#4C8DF6',
  up: '#4C8DF6',
  down: '#F0525F',
  warning: '#F59E0B',
  tabBar: '#0E1626',
  tabInactive: '#6B7690',
};

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}
