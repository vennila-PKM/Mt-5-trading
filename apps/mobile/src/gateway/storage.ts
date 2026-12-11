import * as SecureStore from 'expo-secure-store';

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
