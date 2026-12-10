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
