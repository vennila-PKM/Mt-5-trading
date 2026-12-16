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
  surface: '#F3F4F6',
  surfaceAlt: '#E6E8EB',
  border: '#DCDFE3',
  text: '#15171A',
  textMuted: '#73787F',
  accent: '#1F73E0',
  up: '#1F73E0',
  down: '#DB3237',
  warning: '#B45309',
  tabBar: '#FFFFFF',
  tabInactive: '#8B9097',
};

const dark: Palette = {
  background: '#000000',
  surface: '#141517',
  surfaceAlt: '#222427',
  border: '#2B2D31',
  text: '#ECEDEE',
  textMuted: '#8D9299',
  accent: '#3F8CFF',
  up: '#3F8CFF',
  down: '#FF4D4F',
  warning: '#F5A623',
  tabBar: '#0C0D0E',
  tabInactive: '#777C84',
};

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export type ChartScheme = 'theme' | 'green_on_black' | 'black_on_white';

export const CHART_SCHEME_LABELS: Record<ChartScheme, string> = {
  theme: 'Colour, follows the theme',
  green_on_black: 'Green on black',
  black_on_white: 'Black on white',
};

/** Colours of the chart itself; everything around it uses the app's palette. */
export interface ChartColors {
  background: string;
  grid: string;
  text: string;
  textMuted: string;
  /** Outline and wick of a rising / falling bar. */
  barUp: string;
  barDown: string;
  /** Body of a rising / falling candle. */
  bodyUp: string;
  bodyDown: string;
  line: string;
  bid: string;
  ask: string;
  buy: string;
  sell: string;
  order: string;
}

export function useChartColors(scheme: ChartScheme): ChartColors {
  const c = usePalette();
  if (scheme === 'green_on_black') {
    return {
      background: '#000000', grid: '#22302A', text: '#E6E6E6', textMuted: '#A0A6A3', barUp: '#19D96B', barDown: '#19D96B', bodyUp: '#000000',
      bodyDown: '#FFFFFF', line: '#19D96B', bid: '#8FA3B0', ask: '#FF5A5A', buy: '#4D94FF', sell: '#FF5A5A', order: '#F5A623',
    };
  }
  if (scheme === 'black_on_white') {
    return {
      background: '#FFFFFF', grid: '#E3E5E8', text: '#111111', textMuted: '#6B7076', barUp: '#111111', barDown: '#111111', bodyUp: '#FFFFFF',
      bodyDown: '#111111', line: '#111111', bid: '#7A858F', ask: '#DB3237', buy: '#1F73E0', sell: '#DB3237', order: '#B45309',
    };
  }
  return {
    background: c.background, grid: c.border, text: c.text, textMuted: c.textMuted, barUp: c.up, barDown: c.down, bodyUp: c.up,
    bodyDown: c.down, line: c.accent, bid: c.textMuted, ask: c.down, buy: c.up, sell: c.down, order: c.warning,
  };
}
