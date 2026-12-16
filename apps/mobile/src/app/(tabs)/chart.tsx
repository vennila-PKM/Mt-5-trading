import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DRAWING_KINDS, isTimeframeId, TIMEFRAMES, type DrawingType, type IndicatorInstance, type TimeframeId } from '@mt5/trading-core';

import { IndicatorsSheet } from '@/components/chart/IndicatorsSheet';
import type { ChartType } from '@/components/chart/PriceChart';
import type { RadialItem } from '@/components/chart/RadialMenu';
import { SymbolChart, type SymbolChartHandle } from '@/components/chart/SymbolChart';
import type { TradeEdit } from '@/components/chart/tradeEdit';
import { useDrawings } from '@/components/chart/useDrawings';
import { LoadError } from '@/components/LoadError';
import { ActionSheet, Sheet, type IconName, type SheetMenu } from '@/components/Sheet';
import { Button, EmptyState, ListRow, SectionHeader } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { loadChartPrefs, loadIndicators, saveChartPrefs, saveIndicators, type ChartPrefs } from '@/gateway/storage';
import type { WatchedSymbol } from '@/gateway/types';
import { MAX_FAVORITES, settings, useSettings } from '@/lib/settings';
import { usePalette } from '@/theme/colors';

const CHART_TYPES: { id: ChartType; label: string; icon: IconName }[] = [
  { id: 'bars', label: 'Bar chart', icon: 'podium-outline' },
  { id: 'candles', label: 'Candlesticks', icon: 'stats-chart-outline' },
  { id: 'line', label: 'Line', icon: 'analytics-outline' },
  { id: 'heikin', label: 'Heikin Ashi', icon: 'bar-chart-outline' },
];

type OpenSheet = 'symbol' | 'timeframe' | 'indicators' | 'objects' | 'more' | null;

function isChartType(value: unknown): value is ChartType {
  return CHART_TYPES.some((t) => t.id === value);
}

export default function ChartScreen() {
  const params = useLocalSearchParams<{ symbol?: string }>();
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const { ready, config, client } = useGateway();
  const [prefs, setPrefs] = useState<ChartPrefs | null>(null);
  const [watched, setWatched] = useState<WatchedSymbol[] | null>(null);
  const [timeframeChoice, setTimeframe] = useState<TimeframeId | null>(null);
  const [typeChoice, setType] = useState<ChartType | null>(null);
  const [indicators, setIndicators] = useState<IndicatorInstance[] | null>(null);
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [crosshair, setCrosshair] = useState(false);
  const [placing, setPlacing] = useState<DrawingType | null>(null);
  const [edit, setEdit] = useState<TradeEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chart = useRef<SymbolChartHandle>(null);

  useEffect(() => {
    loadChartPrefs()
      .then(setPrefs)
      .catch(() => setPrefs({}));
    loadIndicators()
      .then(setIndicators)
      .catch(() => setIndicators([]));
  }, []);

  const loadWatched = useCallback(() => {
    client
      ?.watchedSymbols()
      .then((list) => {
        setWatched(list);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [client]);
  useFocusEffect(loadWatched);

  // The symbol comes from the route (Quotes → Chart, or the picker), else the last one shown.
  const symbol = params.symbol ?? prefs?.symbol ?? watched?.[0]?.name;
  const timeframe: TimeframeId = timeframeChoice ?? (prefs?.timeframe && isTimeframeId(prefs.timeframe) ? prefs.timeframe : 'H1');
  const type: ChartType = typeChoice ?? (isChartType(prefs?.type) ? prefs.type : 'candles');
  const drawings = useDrawings(symbol);

  useEffect(() => {
    if (prefs && symbol) saveChartPrefs({ symbol, timeframe, type }).catch(() => undefined);
  }, [prefs, symbol, timeframe, type]);

  const ring = useMemo<RadialItem[]>(
    () => [
      { label: 'Timeframe', text: timeframe, onPress: () => setSheet('timeframe') },
      { label: 'Indicators', text: 'ƒ', onPress: () => setSheet('indicators') },
      { label: 'Chart settings', icon: 'settings-outline', onPress: () => router.push('/settings/chart') },
      { label: 'Crosshair', icon: 'add-outline', onPress: () => setCrosshair(true) },
      { label: 'Objects', icon: 'shapes-outline', onPress: () => setSheet('objects') },
    ],
    [timeframe],
  );

  if (!ready) return null;
  const frame = [styles.flex, { paddingTop: insets.top }];
  if (!config) {
    return (
      <View style={frame}>
        <EmptyState
          title="Not connected"
          message="Connect to your gateway to see charts."
          action={<Button title="Connect to gateway" onPress={() => router.push('/gateway')} />}
        />
      </View>
    );
  }
  if (!prefs || !indicators) return <ActivityIndicator style={{ marginTop: insets.top + 32 }} />;

  const close = () => setSheet(null);
  const changeIndicators = (list: IndicatorInstance[]) => {
    setIndicators(list);
    saveIndicators(list).catch(() => undefined);
  };
  const place = (kind: DrawingType) => {
    setCrosshair(false);
    setEdit(null);
    setPlacing(kind);
  };
  const deleteDrawings = () =>
    Alert.alert('Delete all objects?', `${drawings.list.length} on ${symbol}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => drawings.change(() => []) },
    ]);

  const moreMenu: SheetMenu | null =
    sheet === 'more' && symbol
      ? {
          title: symbol,
          actions: [
            {
              label: 'Pending order on the chart',
              detail: 'Drag the price, stop loss and take profit into place',
              icon: 'swap-vertical-outline',
              onPress: () => {
                setCrosshair(false);
                setPlacing(null);
                if (!chart.current?.newPending()) Alert.alert('The chart is still loading', 'Try again when its prices are shown.');
              },
            },
            ...CHART_TYPES.map((t) => ({ label: t.label, icon: t.icon, selected: t.id === type, onPress: () => setType(t.id) })),
            { label: 'Market depth', icon: 'layers-outline', onPress: () => router.push({ pathname: '/depth/[name]', params: { name: symbol } }) },
            { label: 'Properties', icon: 'information-circle-outline', onPress: () => router.push({ pathname: '/symbols/[name]', params: { name: symbol } }) },
            { label: 'Chart settings', icon: 'settings-outline', onPress: () => router.push('/settings/chart') },
          ],
        }
      : null;

  return (
    <View style={frame}>
      <View style={[styles.toolbar, { borderBottomColor: c.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Symbol ${symbol ?? ''}`} onPress={() => setSheet('symbol')} style={styles.symbolButton}>
          <Text style={[styles.symbol, { color: c.text }]} numberOfLines={1}>
            {symbol ?? 'No symbol'}
          </Text>
          <Ionicons name="chevron-down" size={16} color={c.textMuted} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Timeframe ${timeframe}`} onPress={() => setSheet('timeframe')} style={styles.tool}>
          <Text style={[styles.toolText, { color: c.accent }]}>{timeframe}</Text>
        </Pressable>
        <ToolIcon icon="add-outline" label="Crosshair" on={crosshair} onPress={() => setCrosshair((on) => !on)} />
        <Pressable accessibilityRole="button" accessibilityLabel="Indicators" onPress={() => setSheet('indicators')} style={styles.tool}>
          <Text style={[styles.function, { color: c.text }]}>ƒ</Text>
        </Pressable>
        <ToolIcon icon="shapes-outline" label="Objects" onPress={() => setSheet('objects')} />
        <ToolIcon
          icon="document-text-outline"
          label="New order"
          disabled={!symbol}
          onPress={() => symbol && router.push({ pathname: '/trade/new', params: { symbol } })}
        />
        <ToolIcon icon="ellipsis-vertical" label="More" onPress={() => setSheet('more')} />
      </View>

      <LoadError message={!symbol ? error : null} onRetry={loadWatched} />
      {symbol ? (
        <SymbolChart
          ref={chart}
          key={`${symbol}|${timeframe}`}
          symbol={symbol}
          timeframe={timeframe}
          type={type}
          indicators={indicators}
          drawings={drawings}
          placing={placing}
          onPlaced={() => setPlacing(null)}
          edit={edit}
          onEdit={setEdit}
          crosshair={crosshair}
          menu={ring}
        />
      ) : watched ? (
        <EmptyState title="No symbols" message="Add a symbol to Market Watch from the Quotes tab." />
      ) : (
        <ActivityIndicator style={styles.loading} />
      )}

      <Sheet visible={sheet === 'symbol'} onClose={close} title="Symbol">
        <LoadError message={error} onRetry={loadWatched} />
        {watched?.map((s) => (
          <ListRow
            key={s.name}
            title={s.name}
            subtitle={s.description}
            onPress={() => {
              router.setParams({ symbol: s.name });
              close();
            }}
            right={s.name === symbol ? <Ionicons name="checkmark" size={20} color={c.accent} /> : undefined}
          />
        ))}
      </Sheet>

      {sheet === 'timeframe' ? (
        <TimeframeSheet
          value={timeframe}
          onClose={close}
          onChoose={(id) => {
            setTimeframe(id);
            close();
          }}
        />
      ) : null}

      {sheet === 'indicators' ? <IndicatorsSheet list={indicators} onChange={changeIndicators} onClose={close} /> : null}

      <Sheet visible={sheet === 'objects'} onClose={close} title="Objects" subtitle={symbol ? `Kept on ${symbol}, on every timeframe` : undefined}>
        {[...new Set(DRAWING_KINDS.map((k) => k.group))].map((group) => (
          <View key={group}>
            <SectionHeader title={group} />
            {DRAWING_KINDS.filter((k) => k.group === group).map((k) => (
              <ListRow
                key={k.type}
                title={k.name}
                onPress={() => {
                  close();
                  place(k.type);
                }}
              />
            ))}
          </View>
        ))}
        {drawings.list.length ? (
          <View style={styles.pad}>
            <Button
              title={`Delete all objects (${drawings.list.length})`}
              variant="danger"
              onPress={() => {
                close();
                deleteDrawings();
              }}
            />
          </View>
        ) : null}
      </Sheet>

      <ActionSheet menu={moreMenu} onClose={close} />
    </View>
  );
}

function ToolIcon({ icon, label, on, disabled, onPress }: { icon: IconName; label: string; on?: boolean; disabled?: boolean; onPress(): void }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.tool, on ? { backgroundColor: c.accent } : null]}
    >
      <Ionicons name={icon} size={23} color={on ? '#FFFFFF' : c.text} />
    </Pressable>
  );
}

/** Favourites first; holding a timeframe adds it to them or takes it out. */
function TimeframeSheet({ value, onChoose, onClose }: { value: TimeframeId; onChoose(id: TimeframeId): void; onClose(): void }) {
  const c = usePalette();
  const { timeframes: favorites } = useSettings();
  const toggle = (id: TimeframeId) => {
    const has = favorites.includes(id);
    if (!has && favorites.length >= MAX_FAVORITES) {
      Alert.alert('Favourites are full', `At most ${MAX_FAVORITES} timeframes. Hold one of them to take it out first.`);
      return;
    }
    if (has && favorites.length === 1) return;
    settings.update({ timeframes: has ? favorites.filter((t) => t !== id) : [...favorites, id] }).catch(() => undefined);
  };
  const cells = (ids: TimeframeId[]) => (
    <View style={styles.cells}>
      {ids.map((id) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={`Timeframe ${id}`}
          accessibilityHint="Hold to change favourites"
          accessibilityState={{ selected: id === value }}
          onPress={() => onChoose(id)}
          onLongPress={() => toggle(id)}
          style={({ pressed }) => [
            styles.cell,
            { borderColor: id === value ? c.accent : c.border, backgroundColor: id === value ? c.accent : pressed ? c.surfaceAlt : c.surface },
          ]}
        >
          <Text style={[styles.cellText, { color: id === value ? '#FFFFFF' : c.text }]}>{id}</Text>
        </Pressable>
      ))}
    </View>
  );
  const others = TIMEFRAMES.map((t) => t.id).filter((id) => !favorites.includes(id));
  return (
    <Sheet visible onClose={onClose} title="Timeframe" subtitle="Hold one to add it to the favourites or take it out">
      <SectionHeader title="Favourites" />
      {cells(favorites)}
      {others.length ? <SectionHeader title="Others" /> : null}
      {cells(others)}
      <View style={styles.pad} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 32 },
  pad: { padding: 16 },
  toolbar: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 6, paddingVertical: 4, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  symbolButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40 },
  symbol: { flexShrink: 1, fontSize: 17, fontWeight: '700' },
  tool: { minWidth: 38, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  toolText: { fontSize: 15, fontWeight: '700' },
  function: { fontSize: 23, fontStyle: 'italic', fontWeight: '600' },
  cells: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 },
  cell: { width: 60, height: 42, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  cellText: { fontSize: 15, fontWeight: '600' },
});
