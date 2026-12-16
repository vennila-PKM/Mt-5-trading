import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import { isTimeframeId, MAX_DEFAULT_VOLUME, MAX_DEVIATION_POINTS, QUICK_TIMEFRAMES, TIMEFRAMES, type TimeframeId } from '@mt5/trading-core';

import { loadAppSettings, saveAppSettings } from '@/gateway/storage';
import { CHART_SCHEME_LABELS, type ChartScheme } from '@/theme/colors';

export type ThemeChoice = 'system' | 'light' | 'dark';

/** What the chart draws besides the bars. */
export interface ChartDisplay {
  /** Open / high / low / close of the bar under the crosshair (else the newest), top left. */
  ohlc: boolean;
  grid: boolean;
  /** Ask price line, next to the bid line. */
  askLine: boolean;
  /** Positions, their stop loss / take profit, and pending orders. */
  tradeLevels: boolean;
  /** Tick volume of each bar, in a strip under the prices. */
  volumes: boolean;
  /** Lines where a new day (or a longer period on longer timeframes) begins. */
  separators: boolean;
}

/** Most timeframes kept as favourites. */
export const MAX_FAVORITES = 9;

export interface TradingSettings {
  /** Volume new orders start with, in lots; null starts at the symbol's minimum. */
  defaultVolume: number | null;
  /** Maximum slippage in points for market orders and closes; null uses the gateway's setting. */
  deviation: number | null;
  /** Orders go out without a confirmation step, and the chart shows a Sell / Buy panel. */
  oneTap: boolean;
}

export interface AppSettings {
  theme: ThemeChoice;
  /** Quotes with spread, time, high and low; otherwise only bid and ask. */
  advancedQuotes: boolean;
  /** Timeframes listed first on the chart. */
  timeframes: TimeframeId[];
  chartScheme: ChartScheme;
  chart: ChartDisplay;
  trading: TradingSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  advancedQuotes: true,
  timeframes: [...QUICK_TIMEFRAMES],
  chartScheme: 'theme',
  chart: { ohlc: true, grid: true, askLine: false, tradeLevels: true, volumes: false, separators: false },
  trading: { defaultVolume: null, deviation: null, oneTap: false },
};

const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const numberOrNull = (value: unknown, max: number, integer: boolean): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max && (!integer || Number.isInteger(value)) ? value : null;

/** Favourite timeframes, shortest first, without repeats. */
export function sanitizeTimeframes(raw: unknown): TimeframeId[] {
  const chosen = Array.isArray(raw) ? raw.filter((t): t is TimeframeId => typeof t === 'string' && isTimeframeId(t)) : [];
  const list = TIMEFRAMES.map((t) => t.id).filter((id) => chosen.includes(id)).slice(0, MAX_FAVORITES);
  return list.length ? list : [...QUICK_TIMEFRAMES];
}

/** Settings as stored, with anything missing or malformed replaced by its default. */
export function sanitizeSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | unknown>;
  const chart = (r.chart && typeof r.chart === 'object' ? r.chart : {}) as Record<string, unknown>;
  const trading = (r.trading && typeof r.trading === 'object' ? r.trading : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const volume = numberOrNull(trading.defaultVolume, MAX_DEFAULT_VOLUME, false);
  return {
    theme: r.theme === 'light' || r.theme === 'dark' ? r.theme : 'system',
    advancedQuotes: bool(r.advancedQuotes, d.advancedQuotes),
    timeframes: sanitizeTimeframes(r.timeframes),
    chartScheme: typeof r.chartScheme === 'string' && Object.hasOwn(CHART_SCHEME_LABELS, r.chartScheme) ? (r.chartScheme as ChartScheme) : d.chartScheme,
    chart: {
      ohlc: bool(chart.ohlc, d.chart.ohlc),
      grid: bool(chart.grid, d.chart.grid),
      askLine: bool(chart.askLine, d.chart.askLine),
      tradeLevels: bool(chart.tradeLevels, d.chart.tradeLevels),
      volumes: bool(chart.volumes, d.chart.volumes),
      separators: bool(chart.separators, d.chart.separators),
    },
    trading: {
      defaultVolume: volume !== null && volume > 0 ? volume : null,
      deviation: numberOrNull(trading.deviation, MAX_DEVIATION_POINTS, true),
      oneTap: bool(trading.oneTap, d.trading.oneTap),
    },
  };
}

function applyTheme(theme: ThemeChoice): void {
  // Overrides the scheme useColorScheme() reports across the app; 'auto' follows the phone again.
  Appearance.setColorScheme(theme === 'system' ? 'auto' : theme);
}

/** The app's settings: read once at start, saved on every change. */
class SettingsStore {
  private value: AppSettings = DEFAULT_SETTINGS;
  private listeners = new Set<() => void>();

  get = (): AppSettings => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  async load(): Promise<void> {
    try {
      this.set(sanitizeSettings(await loadAppSettings()), true);
    } catch {
      this.set(DEFAULT_SETTINGS, true);
    }
  }

  /** Change some settings; they apply at once and are saved in the background. */
  update(change: {
    theme?: ThemeChoice;
    advancedQuotes?: boolean;
    timeframes?: TimeframeId[];
    chartScheme?: ChartScheme;
    chart?: Partial<ChartDisplay>;
    trading?: Partial<TradingSettings>;
  }): Promise<void> {
    const next: AppSettings = {
      theme: change.theme ?? this.value.theme,
      advancedQuotes: change.advancedQuotes ?? this.value.advancedQuotes,
      timeframes: change.timeframes ? sanitizeTimeframes(change.timeframes) : this.value.timeframes,
      chartScheme: change.chartScheme ?? this.value.chartScheme,
      chart: { ...this.value.chart, ...change.chart },
      trading: { ...this.value.trading, ...change.trading },
    };
    this.set(next);
    return saveAppSettings(next);
  }

  private set(next: AppSettings, applyAll = false): void {
    if (applyAll || next.theme !== this.value.theme) applyTheme(next.theme);
    this.value = next;
    this.listeners.forEach((l) => l());
  }
}

export const settings = new SettingsStore();

export function useSettings(): AppSettings {
  return useSyncExternalStore(settings.subscribe, settings.get, settings.get);
}
