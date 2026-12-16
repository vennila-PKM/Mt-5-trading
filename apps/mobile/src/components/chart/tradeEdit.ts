import {
  isStopLimit,
  normalizePrice,
  ORDER_TYPE_LABELS,
  orderTypeFromMt5,
  pendingTypeAt,
  positionSide,
  sideOf,
  validateOrder,
  validateStops,
  type ChartBar,
  type FormIssue,
  type Market,
  type OrderType,
  type Side,
} from '@mt5/trading-core';

import type { PendingOrder, Position } from '@/gateway/types';
import type { FormSpec } from '@/lib/spec';
import type { ChartColors } from '@/theme/colors';

import type { ChartLevel } from './PriceChart';

/** Trade levels being moved on the chart. Nothing is sent until the trader presses Modify. */
export interface TradeEdit {
  symbol: string;
  kind: 'position' | 'order' | 'new';
  /** 0 for a new order. */
  ticket: number;
  side: Side;
  /** Null for a position and for a new order, whose type follows from its price. */
  type: OrderType | null;
  price: number;
  stoplimit: number | null;
  sl: number | null;
  tp: number | null;
  /** Prices the chart's scale must include; left alone while a level is dragged. */
  fit: number[];
}

type Part = 'price' | 'stoplimit' | 'sl' | 'tp';

const levelKey = (kind: TradeEdit['kind'], ticket: number, part: Part) => `${kind}:${ticket}:${part}`;

export function parseLevelKey(key: string): { kind: TradeEdit['kind']; ticket: number; part: Part } {
  const [kind, ticket, part] = key.split(':');
  return { kind: kind as TradeEdit['kind'], ticket: Number(ticket), part: part as Part };
}

const withFit = (edit: Omit<TradeEdit, 'fit'>): TradeEdit => ({
  ...edit,
  fit: [edit.kind === 'position' ? null : edit.price, edit.stoplimit, edit.sl, edit.tp].filter((p): p is number => p !== null),
});

export function editPosition(p: Position): TradeEdit {
  return withFit({
    symbol: p.symbol,
    kind: 'position',
    ticket: p.ticket,
    side: positionSide(p.type),
    type: null,
    price: p.price_open,
    stoplimit: null,
    sl: p.sl || null,
    tp: p.tp || null,
  });
}

export function editOrder(o: PendingOrder): TradeEdit | null {
  const type = orderTypeFromMt5(o.type);
  if (!type) return null;
  return withFit({
    symbol: o.symbol,
    kind: 'order',
    ticket: o.ticket,
    side: sideOf(type),
    type,
    price: o.price_open,
    stoplimit: isStopLimit(type) ? o.price_stoplimit : null,
    sl: o.sl || null,
    tp: o.tp || null,
  });
}

/** A distance that looks right on this chart: twice the usual bar, and never nearer than the broker allows. */
export function usualDistance(bars: readonly ChartBar[], spec: FormSpec): number {
  const recent = bars.slice(-50);
  const height = recent.reduce((sum, b) => sum + b.high - b.low, 0) / Math.max(1, recent.length);
  return Math.max(height * 2, spec.stopsLevel * spec.point * 1.5, spec.tickSize * 10);
}

/** A new pending order a little better than the market, so it starts as a limit order. */
export function newOrderEdit(symbol: string, side: Side, market: Market, distance: number, spec: FormSpec): TradeEdit {
  const price = side === 'buy' ? market.ask - distance : market.bid + distance;
  return withFit({ symbol, kind: 'new', ticket: 0, side, type: null, price: normalizePrice(price, spec), stoplimit: null, sl: null, tp: null });
}

export function editType(edit: TradeEdit, market: Market): OrderType {
  return edit.type ?? pendingTypeAt(edit.side, edit.price, market);
}

/** Adds a stop at the usual distance, or takes it away. */
export function toggleStop(edit: TradeEdit, part: 'sl' | 'tp', market: Market, distance: number, spec: FormSpec): TradeEdit {
  if (edit[part] !== null) return withFit({ ...edit, [part]: null });
  const from = edit.kind === 'position' ? (edit.side === 'buy' ? market.bid : market.ask) : (edit.stoplimit ?? edit.price);
  const up = (edit.side === 'buy') === (part === 'tp');
  return withFit({ ...edit, [part]: normalizePrice(from + (up ? distance : -distance), spec) });
}

export function moveLevel(edit: TradeEdit, part: Part, price: number, done: boolean, spec: FormSpec): TradeEdit {
  const next = { ...edit, [part]: normalizePrice(price, spec) };
  return done ? withFit(next) : next;
}

export function editIssues(edit: TradeEdit, volume: number, market: Market, spec: FormSpec): FormIssue[] {
  const sl = edit.sl ?? undefined;
  const tp = edit.tp ?? undefined;
  if (edit.kind === 'position') return validateStops(edit.side, market, sl, tp, spec);
  return validateOrder({ type: editType(edit, market), volume, price: edit.price, stoplimit: edit.stoplimit ?? undefined, sl, tp }, market, spec);
}

export function editChanged(edit: TradeEdit, saved: TradeEdit | null): boolean {
  return !saved || (['price', 'stoplimit', 'sl', 'tp'] as const).some((k) => edit[k] !== saved[k]);
}

/** The lines of one position or order, as it is or as it is being changed. */
export function editLevels(edit: TradeEdit, label: string, c: ChartColors, draggable: boolean): ChartLevel[] {
  const { kind, ticket } = edit;
  const color = kind === 'position' ? (edit.side === 'buy' ? c.buy : c.sell) : c.order;
  const out: ChartLevel[] = [{ key: levelKey(kind, ticket, 'price'), price: edit.price, color, label, draggable: draggable && kind !== 'position' }];
  if (edit.stoplimit !== null) out.push({ key: levelKey(kind, ticket, 'stoplimit'), price: edit.stoplimit, color, label: 'limit', draggable });
  if (edit.sl !== null) out.push({ key: levelKey(kind, ticket, 'sl'), price: edit.sl, color: c.sell, label: 'SL', draggable });
  if (edit.tp !== null) out.push({ key: levelKey(kind, ticket, 'tp'), price: edit.tp, color: c.buy, label: 'TP', draggable });
  return out;
}

export function typeLabel(type: OrderType): string {
  return ORDER_TYPE_LABELS[type].toLowerCase();
}
