/** Display formatting shared by screens. */

/** HH:MM:SS of a trade-server timestamp. MT5 timestamps already carry the server's clock. */
export function formatServerTime(seconds: number): string {
  const d = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** Money with thousands separators and two decimals, e.g. 99,999.98 USD. */
export function formatMoney(value: number, currency?: string): string {
  const text = value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${text} ${currency}` : text;
}

export function formatPercent(value: number): string {
  return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/** YYYY.MM.DD HH:MM:SS of a trade-server timestamp (the date style trading terminals use). */
export function formatServerDateTime(seconds: number): string {
  const d = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())} ${formatServerTime(seconds)}`;
}

/** Signed money, e.g. +12.30 or -4.05, for profits. */
export function formatProfit(value: number): string {
  const text = formatMoney(Math.abs(value));
  return value > 0 ? `+${text}` : value < 0 ? `-${text}` : text;
}

/**
 * A moment on the phone's own clock (for gateway notifications, which are stamped in UTC):
 * "14:03" today, "9 Dec 14:03" on another day this year, "9 Dec 2025 14:03" otherwise.
 */
export function formatLocalMoment(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return time;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${month}${year} ${time}`;
}
