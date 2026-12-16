import * as SecureStore from 'expo-secure-store';
import { sanitizeDrawings, sanitizeIndicators, type Drawing, type IndicatorInstance } from '@mt5/trading-core';

/**
 * Persistent settings, kept in the platform's secure storage (Android Keystore / iOS Keychain).
 * Broker account passwords are never stored: only login number, server and display name.
 */

export interface GatewayConfig {
  url: string;
  token: string;
}

export interface KnownAccount {
  login: number;
  server: string;
  name: string;
}

const CONFIG_KEY = 'gateway.config';
const ACCOUNTS_KEY = 'accounts.known';

async function readJson<T>(key: string): Promise<T | null> {
  const raw = await SecureStore.getItemAsync(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function loadConfig(): Promise<GatewayConfig | null> {
  const value = await readJson<GatewayConfig>(CONFIG_KEY);
  return value?.url && value.token ? value : null;
}

export async function saveConfig(config: GatewayConfig): Promise<void> {
  await SecureStore.setItemAsync(CONFIG_KEY, JSON.stringify(config));
}

export async function clearConfig(): Promise<void> {
  await SecureStore.deleteItemAsync(CONFIG_KEY);
}

export async function loadKnownAccounts(): Promise<KnownAccount[]> {
  return (await readJson<KnownAccount[]>(ACCOUNTS_KEY)) ?? [];
}

export async function saveKnownAccounts(accounts: KnownAccount[]): Promise<void> {
  await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(accounts));
}

/** Insert or refresh an account (matched by login + server), most recent first. */
export function upsertAccount(list: KnownAccount[], account: KnownAccount): KnownAccount[] {
  const rest = list.filter((a) => !(a.login === account.login && a.server === account.server));
  return [account, ...rest];
}

/** Last chart shown, so the Chart tab reopens where the user left it. */
export interface ChartPrefs {
  symbol?: string;
  timeframe?: string;
  type?: string;
}

const CHART_KEY = 'chart.prefs';

export async function loadChartPrefs(): Promise<ChartPrefs> {
  return (await readJson<ChartPrefs>(CHART_KEY)) ?? {};
}

export async function saveChartPrefs(prefs: ChartPrefs): Promise<void> {
  await SecureStore.setItemAsync(CHART_KEY, JSON.stringify(prefs));
}

/**
 * Long values are cut into parts: some iPhones refuse secure-storage values over about 2 KB. The
 * first entry says how many parts there are and is written last, so a write that was cut short
 * leaves the old list or an unreadable one (read as empty), never a mixture.
 */
const PART = 600; // characters; at most 1.8 KB in UTF-8

async function saveLong(key: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value);
  const parts = Math.ceil(text.length / PART);
  const before = (await readJson<{ parts: number }>(key))?.parts ?? 0;
  for (let i = 0; i < parts; i++) await SecureStore.setItemAsync(`${key}.${i}`, text.slice(i * PART, (i + 1) * PART));
  await SecureStore.setItemAsync(key, JSON.stringify({ parts }));
  for (let i = parts; i < before; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
}

async function loadLong(key: string): Promise<unknown> {
  const head = await readJson<{ parts: number }>(key);
  if (!head || !Number.isInteger(head.parts)) return null;
  const parts = await Promise.all(Array.from({ length: head.parts }, (_, i) => SecureStore.getItemAsync(`${key}.${i}`)));
  try {
    return JSON.parse(parts.join(''));
  } catch {
    return null;
  }
}

/** Reads and writes of these lists go one after another: none sees, or overwrites, a half-written one. */
let writing: Promise<unknown> = Promise.resolve();
function queued<T>(task: () => Promise<T>): Promise<T> {
  const next = writing.then(task, task);
  writing = next.catch(() => undefined);
  return next;
}

const INDICATORS_KEY = 'chart.indicators';

export async function loadIndicators(): Promise<IndicatorInstance[]> {
  return sanitizeIndicators(await queued(() => loadLong(INDICATORS_KEY)));
}

export function saveIndicators(list: IndicatorInstance[]): Promise<void> {
  return queued(() => saveLong(INDICATORS_KEY, list));
}

/** Storage keys allow only letters, digits and ". - _"; symbols can have others, such as "#". */
function drawingsKey(symbol: string): string {
  return `chart.drawings.${symbol.replace(/[^A-Za-z0-9]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}-`)}`;
}

export async function loadDrawings(symbol: string): Promise<Drawing[]> {
  return sanitizeDrawings(await queued(() => loadLong(drawingsKey(symbol))));
}

export function saveDrawings(symbol: string, list: Drawing[]): Promise<void> {
  return queued(() => saveLong(drawingsKey(symbol), list));
}

/** Which gateway notifications also appear as phone notifications. */
export interface PhoneNotificationPrefs {
  /** Off until the user turns it on (the phone then asks for permission). */
  enabled: boolean;
  priceAlerts: boolean;
  trades: boolean;
  orders: boolean;
  balance: boolean;
}

export const DEFAULT_PHONE_PREFS: PhoneNotificationPrefs = {
  enabled: false,
  priceAlerts: true,
  trades: true,
  orders: true,
  balance: true,
};

const PHONE_KEY = 'notify.phone';

export async function loadPhonePrefs(): Promise<PhoneNotificationPrefs> {
  return { ...DEFAULT_PHONE_PREFS, ...((await readJson<Partial<PhoneNotificationPrefs>>(PHONE_KEY)) ?? {}) };
}

export async function savePhonePrefs(prefs: PhoneNotificationPrefs): Promise<void> {
  await SecureStore.setItemAsync(PHONE_KEY, JSON.stringify(prefs));
}

/** App settings: appearance, chart display and trading defaults. Validated by `lib/settings`. */
const SETTINGS_KEY = 'app.settings';

export async function loadAppSettings(): Promise<unknown> {
  return readJson<unknown>(SETTINGS_KEY);
}

export async function saveAppSettings(settings: object): Promise<void> {
  await SecureStore.setItemAsync(SETTINGS_KEY, JSON.stringify(settings));
}
