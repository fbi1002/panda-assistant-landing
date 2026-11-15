'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Calculator, ClipboardList, Gauge, History as HistoryIcon, Settings as SettingsIcon, X } from 'lucide-react';

import { IdlePanel } from '@/features/delivery/main/components/views/IdlePanel';
import { RunningPanel } from '@/features/delivery/main/components/views/RunningPanel';
import { QueueView } from '@/features/delivery/main/components/QueueView';
import { HistoryView } from '@/features/delivery/main/components/views/HistoryView';
import { SettingsView } from '@/features/delivery/main/components/views/SettingsView';
import { OfferSummary } from '@/features/delivery/main/components/views/OfferSummary';

import {
  DATA_KEY,
  LEGACY_DATA_KEY,
  RUN_SNAPSHOT_KEY,
  RUN_SNAPSHOT_MAX_AGE_MS,
} from '@/features/delivery/main/lib/storage-keys';
import {
  calcBaseCost,
  calcMinExpectedFee,
  calcMultiplier,
  describeOfferLevel,
  evaluateOfferForVehicle,
  formatRewardBreakdown,
  resolveOrderType,
} from '@/features/delivery/main/lib/offer-evaluation';
import {
  RATE_RULES_OPTIONS,
  RATE_RULES_STORAGE_KEY,
  resolveRateRules,
  resolveRuleVersionFromStorage,
} from '@/features/delivery/main/lib/rate-rules';
import {
  createHudActionDeduper,
  decideHudIntent,
  describeHudStatus,
  parseHudAction,
  resolveEffectiveHudMode,
  shouldScheduleAutoSimplify,
} from '@/features/delivery/main/hud/hud-controller';
import { HudDebugPanel } from '@/features/delivery/main/hud/HudDebugPanel';
import {
  calcGlobalCpm,
  calcNetPerKm,
  calcPlannedFee,
  calcPlannedMinutes,
  calcRemainingSeconds,
  calcTakeRatePercent,
} from '@/features/delivery/main/lib/metrics';
import {
  calcVehicleVariableCostPerKm,
  createDefaultVehicle,
  toDateKeyFromDate,
} from '@/features/delivery/main/lib/settings-utils';
import {
  buildDailySnapshotCsv,
  buildDailySnapshotFileName,
  buildHistoryCsv,
  buildHistoryCsvFileName,
  clampBatchCount,
  createOrder,
  formatRunTimeLabel,
  normalizeMoneyInputDisplay,
  resolveAddOnModalDefaults,
  splitFeeAcrossOrders,
} from '@/features/delivery/main/lib/run-utils';
import {
  addAppStateListener,
  buildHudShowPayload,
  buildHudUpdatePayload,
  consumeHudAction,
  hideHud,
  isAndroidNative,
  CsvExport,
  showHud,
  updateHud,
} from '@/features/delivery/main/lib/native-plugins';
import type { HudPayloadSeed } from '@/features/delivery/main/lib/native-plugins';
import {
  calcHudLayout,
  normalizeHudAutoSimpleSeconds,
  HUD_AUTO_SIMPLE_SECONDS_OPTIONS,
} from '@/features/delivery/main/lib/hud-layout';
import type {
  DailySnapshot,
  DeliveryAppState,
  OldRun,
  Order,
  PendingUndoAction,
  Run,
  VehicleId,
  VehicleProfile,
} from '@/features/delivery/main/types';
import { APP_VERSION } from '@/features/delivery/app-version';

type TabKey = 'calculator' | 'queue' | 'history' | 'settings';
type ActiveModal = 'addOn' | 'change' | 'editOrder' | null;

type HudMode = 'full' | 'simple';

interface AppSettings {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  longPressConfirmEnabled: boolean;
  gpsRecordEnabled: boolean;
  distanceCorrectionEnabled: boolean;
  takeRateEnabled: boolean;
  hudEnabled: boolean;
  hudMode: HudMode;
  hudSizePercent: number;
  hudAutoSimplifySeconds: number;
  dailyGoal: number;
  blacklist: string[];
}

interface PersistedData {
  vehicles: VehicleProfile[];
  activeVehicleId: VehicleId;
  history: Array<Run | OldRun>;
  dailySnapshots: DailySnapshot[];
  monthlyMaintenanceCosts: Record<string, number>;
  settings: AppSettings;
  dayDate: string;
  dayOrders: number;
  dayTotal: number;
  onlineSeconds: number;
  idleSeconds: number;
  deliverySeconds: number;
  acceptedOfferCount: number;
  appearedOfferCount: number;
}

interface RunSnapshot {
  orders: Order[];
  currentLegIndex: number;
  startTime: number;
  distanceKm: number;
  distanceResetUsed: boolean;
  savedAt: number;
  feeInput: string;
  estTimeInput: string;
  batchCount: number;
}

const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  vibrationEnabled: true,
  longPressConfirmEnabled: true,
  gpsRecordEnabled: true,
  distanceCorrectionEnabled: true,
  takeRateEnabled: true,
  hudEnabled: false,
  hudMode: 'full',
  hudSizePercent: 100,
  hudAutoSimplifySeconds: 0,
  dailyGoal: 2000,
  blacklist: [],
};

const DEFAULT_VEHICLES: VehicleProfile[] = [
  createDefaultVehicle('vehicle1', 'gas', '光陽', 'GP 125'),
  createDefaultVehicle('vehicle2', 'ev_metered', 'Gogoro', 'VIVA'),
];

const createDefaultData = (): PersistedData => ({
  vehicles: DEFAULT_VEHICLES,
  activeVehicleId: 'vehicle1',
  history: [],
  dailySnapshots: [],
  monthlyMaintenanceCosts: {},
  settings: DEFAULT_SETTINGS,
  dayDate: toDateKeyFromDate(new Date()),
  dayOrders: 0,
  dayTotal: 0,
  onlineSeconds: 0,
  idleSeconds: 0,
  deliverySeconds: 0,
  acceptedOfferCount: 0,
  appearedOfferCount: 0,
});

const readJson = <T,>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const writeJson = (key: string, value: unknown) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota or private mode: ignore, the app keeps working in memory.
  }
};

const formatStopwatch = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

export default function DeliveryDashboard() {
  const [hydrated, setHydrated] = useState(false);
  const [data, setData] = useState<PersistedData>(() => createDefaultData());
  const [tab, setTab] = useState<TabKey>('calculator');
  const [appState, setAppState] = useState<DeliveryAppState>('idle');
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);

  const [feeInput, setFeeInput] = useState('');
  const [estTimeInput, setEstTimeInput] = useState('');
  const [batchCount, setBatchCount] = useState(1);
  const [multiplierBaseFeeInput, setMultiplierBaseFeeInput] = useState('');
  const [blacklistCheckInput, setBlacklistCheckInput] = useState('');

  const [orders, setOrders] = useState<Order[]>([]);
  const [currentLegIndex, setCurrentLegIndex] = useState(0);
  const [runStartTime, setRunStartTime] = useState(0);
  const [runDistanceKm, setRunDistanceKm] = useState(0);
  const [distanceResetUsed, setDistanceResetUsed] = useState(false);
  const [pendingUndo, setPendingUndo] = useState<PendingUndoAction | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [addOnDraft, setAddOnDraft] = useState<{ feeInput: string; count: number }>({ feeInput: '', count: 1 });
  const [hudAutoSimplified, setHudAutoSimplified] = useState(false);

  // 專法規則版本：設定頁可切換 legacy / act-20260721，選擇存進 localStorage。
  const [rules, setRules] = useState(() => resolveRateRules(resolveRuleVersionFromStorage()));
  // 小費（專法第 2 條：不計入報酬、不計入評級）。
  const [tipInput, setTipInput] = useState('');

  // HUD 診斷：只在 ?hudDebug=1 時顯示面板。
  const [hudDebugVisible, setHudDebugVisible] = useState(false);
  const [hudDiagnostics, setHudDiagnostics] = useState({
    accepted: 0,
    dropped: 0,
    lastRaw: '',
    lastIntent: '',
  });
  const [isBackground, setIsBackground] = useState(false);
  const hudDeduperRef = useRef(createHudActionDeduper());

  const runStateRef = useRef<{ orders: Order[]; currentLegIndex: number }>({ orders: [], currentLegIndex: 0 });
  runStateRef.current = { orders, currentLegIndex };

  const settings = data.settings;
  const activeVehicle = useMemo(
    () => data.vehicles.find((vehicle) => vehicle.id === data.activeVehicleId) ?? data.vehicles[0] ?? null,
    [data.vehicles, data.activeVehicleId]
  );
  const variableCostPerKm = useMemo(() => calcVehicleVariableCostPerKm(activeVehicle), [activeVehicle]);

  // ---------------------------------------------------------------- hydration
  useEffect(() => {
    const stored = readJson<PersistedData>(DATA_KEY) ?? readJson<PersistedData>(LEGACY_DATA_KEY);
    if (stored) {
      const merged: PersistedData = {
        ...createDefaultData(),
        ...stored,
        settings: { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) },
        vehicles: Array.isArray(stored.vehicles) && stored.vehicles.length > 0 ? stored.vehicles : DEFAULT_VEHICLES,
      };
      if (merged.dayDate !== toDateKeyFromDate(new Date())) {
        merged.dayDate = toDateKeyFromDate(new Date());
        merged.dayOrders = 0;
        merged.dayTotal = 0;
      }
      setData(merged);
    }
    const snapshot = readJson<RunSnapshot>(RUN_SNAPSHOT_KEY);
    if (snapshot && Array.isArray(snapshot.orders) && snapshot.orders.length > 0) {
      const age = Date.now() - (snapshot.savedAt ?? 0);
      if (age > 0 && age < RUN_SNAPSHOT_MAX_AGE_MS) {
        setOrders(snapshot.orders);
        setCurrentLegIndex(snapshot.currentLegIndex ?? 0);
        setRunStartTime(snapshot.startTime ?? Date.now());
        setRunDistanceKm(snapshot.distanceKm ?? 0);
        setDistanceResetUsed(bool(snapshot.distanceResetUsed));
        setFeeInput(snapshot.feeInput ?? '');
        setEstTimeInput(snapshot.estTimeInput ?? '');
        setBatchCount(clampBatchCount(snapshot.batchCount ?? 1));
        setAppState('running');
      }
    }
    setHydrated(true);
  }, []);

  // ------------------------------------------------------------------ persist
  useEffect(() => {
    if (!hydrated) return;
    writeJson(DATA_KEY, data);
  }, [data, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    if (appState !== 'running' || orders.length === 0) {
      if (typeof window !== 'undefined') window.localStorage.removeItem(RUN_SNAPSHOT_KEY);
      return;
    }
    const snapshot: RunSnapshot = {
      orders,
      currentLegIndex,
      startTime: runStartTime,
      distanceKm: runDistanceKm,
      distanceResetUsed,
      savedAt: Date.now(),
      feeInput,
      estTimeInput,
      batchCount,
    };
    writeJson(RUN_SNAPSHOT_KEY, snapshot);
  }, [hydrated, appState, orders, currentLegIndex, runStartTime, runDistanceKm, distanceResetUsed, feeInput, estTimeInput, batchCount]);

  // -------------------------------------------------------------- clock/undo
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!pendingUndo) return;
    if (now >= pendingUndo.expiresAt) setPendingUndo(null);
  }, [now, pendingUndo]);

  // ---------------------------------------------------------------- GPS track
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    if (!settings.gpsRecordEnabled || appState !== 'running') return;
    let last: GeolocationPosition | null = null;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (last) {
          const meters = haversineMeters(last.coords, position.coords);
          // Ignore jitter below 3 m and implausible jumps above 300 m in one sample.
          if (meters > 3 && meters < 300) {
            setRunDistanceKm((prev) => prev + meters / 1000);
          }
        }
        last = position;
      },
      () => {
        /* permission denied or unavailable: keep the manual distance path */
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [settings.gpsRecordEnabled, appState]);

  // ------------------------------------------------------------------ derived
  const feeValue = Number(feeInput || 0);
  const estMinutes = Number(estTimeInput || 0);
  const multiplierBaseFee = Number(multiplierBaseFeeInput || 0);
  const multiplier = calcMultiplier(feeValue, multiplierBaseFee > 0 ? multiplierBaseFee : calcBaseCost(resolveOrderType(batchCount), batchCount));
  const orderType = resolveOrderType(batchCount);

  const idleEval = useMemo(
    () =>
      evaluateOfferForVehicle(
        {
          totalFee: feeValue,
          minutes: estMinutes,
          orderCount: batchCount,
          orderType,
          multiplier,
          bottomLineAlertEnabled: true,
          // 專法第 2 條：小費不是勞務對價，不計入報酬與評級。
          tipAmount: Number(tipInput || 0),
        },
        activeVehicle,
        rules
      ),
    [feeValue, estMinutes, batchCount, orderType, multiplier, activeVehicle, tipInput, rules]
  );

  const evalConfig = useMemo(() => {
    const described = describeOfferLevel(idleEval.level, idleEval.highRiskAddon);
    switch (idleEval.level) {
      case 'good':
        return { title: described.title, subtitle: described.hint, textColor: 'text-emerald-900', bgColor: 'bg-emerald-100' };
      case 'consider':
        return { title: described.title, subtitle: described.hint, textColor: 'text-amber-900', bgColor: 'bg-amber-100' };
      case 'reject':
        return { title: described.title, subtitle: described.hint, textColor: 'text-rose-900', bgColor: 'bg-rose-100' };
      default:
        return { title: described.title, subtitle: described.hint, textColor: 'text-slate-700', bgColor: 'bg-slate-100' };
    }
  }, [idleEval]);

  const isBlacklisted = useMemo(() => {
    const needle = blacklistCheckInput.trim();
    if (!needle) return false;
    return settings.blacklist.some((entry) => entry && needle.includes(entry));
  }, [blacklistCheckInput, settings.blacklist]);

  const activeOrder = orders[currentLegIndex] ?? null;
  const completedOrders = useMemo(() => orders.filter((order) => order.status === 'completed'), [orders]);
  const isLastLeg = orders.length > 0 && currentLegIndex >= orders.length - 1;
  const totalPlannedFee = useMemo(() => calcPlannedFee(orders), [orders]);
  const plannedMinutes = useMemo(() => calcPlannedMinutes(orders), [orders]);
  const globalCpm = useMemo(() => calcGlobalCpm(totalPlannedFee, plannedMinutes), [totalPlannedFee, plannedMinutes]);
  const runElapsedSeconds = appState === 'running' && runStartTime ? Math.max(0, (now - runStartTime) / 1000) : 0;
  const projectedRemainingSeconds = useMemo(() => calcRemainingSeconds(orders, currentLegIndex), [orders, currentLegIndex]);
  const globalNetPerKm = calcNetPerKm({
    totalFee: totalPlannedFee,
    distanceKm: runDistanceKm,
    variableCostPerKm,
    elapsedSeconds: runElapsedSeconds,
  });
  const pendingQueueCount = Math.max(0, orders.length - currentLegIndex - 1);

  const takeRatePercent = calcTakeRatePercent(data.acceptedOfferCount, data.appearedOfferCount);

  // ------------------------------------------------------------------- helpers
  const patchData = useCallback((patch: Partial<PersistedData> | ((prev: PersistedData) => Partial<PersistedData>)) => {
    setData((prev) => {
      const next = typeof patch === 'function' ? patch(prev) : patch;
      const merged = { ...prev, ...next };
      if (next.settings) merged.settings = { ...prev.settings, ...next.settings };
      return merged;
    });
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      patchData((prev) => ({ settings: { ...prev.settings, ...patch } }));
    },
    [patchData]
  );

  /**
   * 測試用入口：Android 端可用
   *   adb shell am start -n com.deliveryassistant.app/.MainActivity --ez hudOn true --ez hudDebug true
   * 以 `?hudOn=1` 強制開啟 HUD，讓自動化驗證不必先手動點設定；正常啟動不帶參數，行為不變。
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('hudOn') === '1') {
      updateSettings({ hudEnabled: true });
    }
  }, [updateSettings]);

  const resetRunState = useCallback(() => {
    setOrders([]);
    setCurrentLegIndex(0);
    setRunStartTime(0);
    setRunDistanceKm(0);
    setDistanceResetUsed(false);
    setPendingUndo(null);
    setAppState('idle');
  }, []);

  const handleBatchCountChange = useCallback((value: string) => {
    setBatchCount(clampBatchCount(Number(value || 1)));
  }, []);

  const handleClearInputs = useCallback(() => {
    setFeeInput('');
    setEstTimeInput('');
    setBatchCount(1);
    setMultiplierBaseFeeInput('');
    setBlacklistCheckInput('');
  }, []);

  const commitRunToHistory = useCallback(
    (finalOrders: Order[], distanceKm: number) => {
      const fee = finalOrders.reduce((sum, order) => sum + order.fee, 0);
      const duration = finalOrders.reduce((sum, order) => sum + Math.max(0, order.actualDuration), 0);
      const estimated = finalOrders.reduce((sum, order) => sum + Math.max(0, order.estTime) * 60, 0);
      const variableCostTotal = distanceKm * variableCostPerKm;
      const run: Run = {
        id: `run-${Date.now()}`,
        time: formatRunTimeLabel(new Date(runStartTime || Date.now())),
        fee,
        duration: Math.round(duration),
        estimatedDuration: Math.round(estimated),
        estKm: 0,
        distanceKm,
        distanceSource: settings.gpsRecordEnabled ? 'gps' : 'estimated',
        vehicleId: String(data.activeVehicleId),
        variableCostPerKm,
        variableCostTotal,
        netProfit: fee - variableCostTotal,
        orderCount: finalOrders.length,
        cpm: duration > 0 ? fee / (duration / 60) : 0,
        breakdown: finalOrders.map((order) => ({
          fee: order.fee,
          duration: Math.round(Math.max(0, order.actualDuration)),
          cpm: order.actualDuration > 0 ? order.fee / (order.actualDuration / 60) : 0,
        })),
      };
      patchData((prev) => ({
        history: [run, ...prev.history].slice(0, 500),
        dayOrders: prev.dayOrders + finalOrders.length,
        dayTotal: prev.dayTotal + fee,
        deliverySeconds: prev.deliverySeconds + Math.round(duration),
      }));
    },
    [data.activeVehicleId, patchData, runStartTime, settings.gpsRecordEnabled, variableCostPerKm]
  );

  const startDeliveryWith = useCallback(
    (params: { fee: string; count: number; minutes: number }) => {
      const totalFee = Number(params.fee || 0);
      // 歷史 bug：「按了開始配送卻沒反應」。原因是時間欄位可能為空/未同步，
      // 舊版直接 return。這裡改成有金額就一定要動，缺時間時用 20 分鐘的保守預設，
      // 讓使用者至少進得去跑單中，之後可在跑單頁調整。
      const minutes = Number(params.minutes || 0) > 0 ? Number(params.minutes) : 20;
      if (!Number.isFinite(totalFee) || totalFee <= 0) return;
      const count = clampBatchCount(params.count);
      const fees = splitFeeAcrossOrders(totalFee, count);
      const perOrderMinutes = minutes / count;
      const started: Order[] = fees.map((fee, index) =>
        createOrder({
          fee,
          estTime: perOrderMinutes,
          status: index === 0 ? 'active' : 'pending',
          startTime: Date.now(),
        })
      );
      setOrders(started);
      setCurrentLegIndex(0);
      setRunStartTime(Date.now());
      setRunDistanceKm(0);
      setDistanceResetUsed(false);
      setPendingUndo(null);
      setAppState('running');
      setTab('calculator');
      patchData((prev) => ({
        onlineSeconds: prev.onlineSeconds,
        acceptedOfferCount: prev.acceptedOfferCount + 1,
        appearedOfferCount: prev.appearedOfferCount + 1,
      }));
    },
    [patchData]
  );

  const handleStartDelivery = useCallback(() => {
    startDeliveryWith({ fee: feeInput, count: batchCount, minutes: Number(estTimeInput || 0) });
  }, [batchCount, estTimeInput, feeInput, startDeliveryWith]);

  const finishRun = useCallback(
    (finalOrders: Order[], distanceKm: number) => {
      commitRunToHistory(finalOrders, distanceKm);
      setAppState('summary');
      resetRunStateKeepSummary();
    },
    [commitRunToHistory]
  );

  function resetRunStateKeepSummary() {
    // Keep summary visible for one render cycle, then fall back to idle on the next tick.
    window.setTimeout(() => {
      setOrders([]);
      setCurrentLegIndex(0);
      setRunStartTime(0);
      setRunDistanceKm(0);
      setDistanceResetUsed(false);
      setPendingUndo(null);
      setAppState('idle');
    }, 900);
  }

  const completeCurrentLeg = useCallback(() => {
    if (!activeOrder) return;
    const stamped: Order = {
      ...activeOrder,
      status: 'completed',
      actualDuration: Math.max(0, (Date.now() - (runStartTime + 0)) / 1000),
    };
    const nextOrders = orders.map((order, index) => {
      if (index === currentLegIndex) return stamped;
      if (index === currentLegIndex + 1) return { ...order, status: 'active' as const, startTime: Date.now() };
      return order;
    });
    if (isLastLeg) {
      finishRun(nextOrders, runDistanceKm);
      return;
    }
    setOrders(nextOrders);
    setCurrentLegIndex((index) => index + 1);
  }, [activeOrder, currentLegIndex, finishRun, isLastLeg, orders, runDistanceKm, runStartTime]);

  const handleLegComplete = useCallback(() => {
    if (!activeOrder) return;
    setPendingUndo({
      type: 'complete',
      expiresAt: Date.now() + 8000,
      createdAt: Date.now(),
      order: { ...activeOrder },
      orderIndex: currentLegIndex,
      ordersSnapshot: orders.map((order) => ({ ...order })),
      currentLegIndexBefore: currentLegIndex,
      appStateBefore: appState,
      distanceKmBefore: runDistanceKm,
    });
    completeCurrentLeg();
  }, [activeOrder, appState, completeCurrentLeg, currentLegIndex, orders, runDistanceKm]);

  const handleLegCompleteWithUndo = useCallback(() => {
    handleLegComplete();
  }, [handleLegComplete]);

  const handleUndo = useCallback(() => {
    if (!pendingUndo) return;
    setOrders(pendingUndo.ordersSnapshot.map((order) => ({ ...order })));
    setCurrentLegIndex(pendingUndo.currentLegIndexBefore);
    setAppState(pendingUndo.appStateBefore);
    if (typeof pendingUndo.distanceKmBefore === 'number') setRunDistanceKm(pendingUndo.distanceKmBefore);
    setPendingUndo(null);
  }, [pendingUndo]);

  const handleCancelRun = useCallback(() => {
    setPendingUndo({
      type: 'cancel',
      expiresAt: Date.now() + 8000,
      createdAt: Date.now(),
      order: null,
      orderIndex: null,
      ordersSnapshot: orders.map((order) => ({ ...order })),
      currentLegIndexBefore: currentLegIndex,
      appStateBefore: appState,
      distanceKmBefore: runDistanceKm,
    });
    resetRunState();
  }, [appState, currentLegIndex, orders, resetRunState, runDistanceKm]);

  const handleAddOnConfirm = useCallback(
    (feeText: string, count: number) => {
      const fee = Number(feeText || 0);
      if (!Number.isFinite(fee) || fee <= 0) {
        setActiveModal(null);
        return;
      }
      const safeCount = clampBatchCount(count);
      const fees = splitFeeAcrossOrders(fee, safeCount);
      const added: Order[] = fees.map((item) =>
        createOrder({ fee: item, estTime: Math.max(1, (Number(estTimeInput || 0) || 0) / Math.max(1, safeCount)), status: 'pending' })
      );
      setOrders((prev) => [...prev, ...added]);
      setActiveModal(null);
    },
    [estTimeInput]
  );

  const handleDeliverOrder = useCallback(
    (index: number) => {
      if (index !== currentLegIndex) return;
      const order = orders[index];
      if (!order) return;
      const stamped: Order = { ...order, status: 'completed', actualDuration: Math.max(0, (Date.now() - (order.startTime || Date.now())) / 1000) };
      const nextOrders = orders.map((item, i) => (i === index ? stamped : item));
      setOrders(nextOrders);
    },
    [currentLegIndex, orders]
  );

  const handleEditOrder = useCallback((index: number) => {
    const order = orders[index];
    if (!order) return;
    setFeeInput(String(order.fee));
    setEstTimeInput(String(Math.round(order.estTime)));
    setActiveModal('editOrder');
  }, [orders]);

  const handleDeleteOrder = useCallback(
    (index: number) => {
      setOrders((prev) => prev.filter((_, i) => i !== index));
      setCurrentLegIndex((prev) => (prev > index ? prev - 1 : prev));
    },
    []
  );

  const handleReorderOrder = useCallback((fromIndex: number, toIndex: number) => {
    setOrders((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const resetDistanceOnce = useCallback(() => {
    if (distanceResetUsed) return;
    setRunDistanceKm(0);
    setDistanceResetUsed(true);
  }, [distanceResetUsed]);

  const handleNewShift = useCallback(() => {
    patchData({
      dayDate: toDateKeyFromDate(new Date()),
      dayOrders: 0,
      dayTotal: 0,
      onlineSeconds: 0,
      idleSeconds: 0,
      deliverySeconds: 0,
      acceptedOfferCount: 0,
      appearedOfferCount: 0,
    });
  }, [patchData]);

  const handleClearPerformance = useCallback(() => {
    patchData({ history: [] });
  }, [patchData]);

  const setMonthlyMaintenanceCost = useCallback(
    (monthKey: string, value: number) => {
      patchData((prev) => ({
        monthlyMaintenanceCosts: { ...prev.monthlyMaintenanceCosts, [monthKey]: Math.max(0, Number(value) || 0) },
      }));
    },
    [patchData]
  );

  const handleEditRun = useCallback((runId: string) => {
    setData((prev) => ({
      ...prev,
      history: prev.history.filter((run) => run.id !== runId),
    }));
  }, []);

  const handleDeleteRun = useCallback((runId: string) => {
    setData((prev) => ({ ...prev, history: prev.history.filter((run) => run.id !== runId) }));
  }, []);

  const handleExportCSV = useCallback(async () => {
    const built = buildHistoryCsv(data.history);
    const fileName = buildHistoryCsvFileName(new Date());
    const result = await CsvExport.exportCsv({ filename: fileName, content: built.content });
    if (!result.success && typeof window !== 'undefined') {
      // Browser fallback: trigger a local download so the feature still works outside Android.
      const blob = new Blob([built.content], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    }
  }, [data.history]);

  const handleExportDailySnapshots = useCallback(() => {
    const content = buildDailySnapshotCsv(data.dailySnapshots);
    const fileName = buildDailySnapshotFileName(
      data.dailySnapshots[0]?.date ?? toDateKeyFromDate(new Date()),
      toDateKeyFromDate(new Date()),
      'csv'
    );
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [data.dailySnapshots]);

  // ------------------------------------------------------------------- HUD IO
  const hudMode: HudMode = resolveEffectiveHudMode({ mode: settings.hudMode, autoSimplified: hudAutoSimplified });

  const hudLayout = useMemo(
    () =>
      calcHudLayout({
        safeWidthPx: typeof window !== 'undefined' ? window.innerWidth : 400,
        safeHeightPx: typeof window !== 'undefined' ? window.innerHeight : 800,
        sizePercent: settings.hudSizePercent,
        mode: hudMode,
        lockDeviceAspect: false,
      }),
    [hudMode, settings.hudSizePercent]
  );

  // HUD payload 的序號與共用欄位：seq 每次推送遞增，原生端可據此丟棄過期 payload。
  const hudSeqRef = useRef(0);
  const hudShownRef = useRef(false);
  const hudSeedBase = useMemo<Omit<HudPayloadSeed, 'hudPayloadSeq'>>(
    () => ({
      mode: hudMode,
      hudState: appState === 'running' ? 'running' : 'idle',
      uiAppliedSeq: hudSeqRef.current,
      hudScalePercent: settings.hudSizePercent,
      hudSizePercent: settings.hudSizePercent,
      hudLockDeviceAspect: false,
      hudWidthDp: hudLayout.widthDp,
      hudHeightDp: hudLayout.heightDp,
      idleInputMode: 'overlay_input',
      idleEvalLevel: idleEval.level,
      runningEvalLevel: idleEval.level,
      runElapsedSeconds,
      projectedTotalSeconds: plannedMinutes * 60,
      variableCostPerKm,
      currentLeg: currentLegIndex + 1,
      totalLegs: Math.max(1, orders.length || batchCount),
      feeValue: appState === 'running' ? totalPlannedFee : feeValue,
      distanceKmValue: runDistanceKm,
      multiplierValue: Number(multiplier.toFixed(2)),
    }),
    [
      hudMode,
      appState,
      settings.hudSizePercent,
      hudLayout,
      idleEval.level,
      runElapsedSeconds,
      plannedMinutes,
      variableCostPerKm,
      currentLegIndex,
      orders.length,
      batchCount,
      totalPlannedFee,
      feeValue,
      runDistanceKm,
      multiplier,
    ]
  );

  const hudDisplay = useMemo(
    () => ({
      runTime: formatStopwatch(runElapsedSeconds),
      timeEfficiency: String(Math.round(globalCpm)),
      distanceEfficiency: globalNetPerKm === null ? '--' : String(Math.round(globalNetPerKm)),
      distanceKm: runDistanceKm.toFixed(1),
      feeText: `$${(appState === 'running' ? totalPlannedFee : feeValue).toFixed(0)}`,
      orderText: appState === 'running' ? `${Math.min(currentLegIndex + 1, orders.length)}/${orders.length}` : `${batchCount} 單`,
      estimatedKmText: idleEval.estimatedKm.toFixed(1),
      isLastLeg,
    }),
    [appState, batchCount, currentLegIndex, feeValue, globalCpm, globalNetPerKm, idleEval.estimatedKm, isLastLeg, orders.length, runDistanceKm, runElapsedSeconds, totalPlannedFee]
  );

  useEffect(() => {
    if (!settings.hudEnabled || !isAndroidNative()) return;
    hudShownRef.current = true;
    hudSeqRef.current += 1;
    void showHud(buildHudShowPayload({ ...hudSeedBase, hudPayloadSeq: hudSeqRef.current }));
  }, [hudAutoSimplified, hudMode, settings.hudAutoSimplifySeconds, settings.hudEnabled, settings.hudSizePercent, appState, hudSeedBase]);

  useEffect(() => {
    if (!settings.hudEnabled || !isAndroidNative()) {
      // 只有「曾經開過」才需要收起來。若在從未開啟時就送 hideHud，
      // 原生服務會 stopSelf()，接著緊跟的 showHud 建好視窗後服務又被銷毀，
      // 造成「HUD 一閃就消失」的競態（實機驗證：HUD_HIDE→HUD_SHOW→onDestroy）。
      if (hudShownRef.current) {
        hudShownRef.current = false;
        void hideHud();
      }
      return;
    }
    hudSeqRef.current += 1;
    void updateHud(
      buildHudUpdatePayload(
        { ...hudSeedBase, hudPayloadSeq: hudSeqRef.current },
        {
          runTime: hudDisplay.runTime,
          timeEfficiency: hudDisplay.timeEfficiency,
          distanceEfficiency: hudDisplay.distanceEfficiency,
          distanceKm: hudDisplay.distanceKm,
          feeText: hudDisplay.feeText,
          orderText: hudDisplay.orderText,
          estimatedKmText: hudDisplay.estimatedKmText,
          isLastLeg: hudDisplay.isLastLeg,
        }
      )
    );
  }, [appState, hudDisplay, hudMode, settings.hudEnabled, hudSeedBase]);

  // HUD action pump: the native overlay queues actions and JS consumes them.
  useEffect(() => {
    if (!isAndroidNative()) return;
    let cancelled = false;
    const pump = async () => {
      while (!cancelled) {
        let action = '';
        try {
          action = await consumeHudAction();
        } catch {
          action = '';
        }
        if (!action) break;
        handleHudAction(action);
      }
    };
    const timer = window.setInterval(() => {
      void pump();
    }, 900);
    void pump();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appState, orders.length, currentLegIndex, feeInput, estTimeInput, batchCount, hudAutoSimplified]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    void addAppStateListener(({ isActive }) => {
      setIsBackground(!isActive);
      if (isActive) return;
      if (
        !shouldScheduleAutoSimplify({
          hudEnabled: settings.hudEnabled,
          mode: settings.hudMode,
          autoSimplifySeconds: settings.hudAutoSimplifySeconds,
          isBackground: true,
        })
      ) {
        return;
      }
      window.setTimeout(() => setHudAutoSimplified(true), settings.hudAutoSimplifySeconds * 1000);
    });
  }, [settings.hudAutoSimplifySeconds, settings.hudEnabled, settings.hudMode]);

  // 隱藏 HUD 除錯面板：只在網址帶 ?hudDebug=1 時出現，一般使用者看不到。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    setHudDebugVisible(params.get('hudDebug') === '1');
  }, []);

  /**
   * HUD 動作入口：解析 → 去重 → 決策 → 執行。
   * 這裡刻意不直接 switch raw 字串，而是走 hud-controller 的純函式，
   * 這樣「重送的 next_leg 不會重複完成一單」與「idle 收到 complete 不會半套套用」
   * 都是可單元測試的行為，而不是散落在事件處理裡的 if。
   */
  function handleHudAction(raw: string) {
    const now = Date.now();
    if (!hudDeduperRef.current.accept(raw, now)) {
      setHudDiagnostics((prev) => ({
        ...prev,
        dropped: hudDeduperRef.current.droppedCount(),
        lastRaw: raw,
        lastIntent: 'dropped_duplicate',
      }));
      return;
    }

    const action = parseHudAction(raw);
    const intent = decideHudIntent(action, {
      appState,
      hasOrders: orders.length > 0,
      isLastLeg,
      autoSimplified: hudAutoSimplified,
    });

    setHudDiagnostics((prev) => ({
      ...prev,
      accepted: hudDeduperRef.current.acceptedCount(),
      dropped: hudDeduperRef.current.droppedCount(),
      lastRaw: raw,
      lastIntent: intent.type,
    }));

    switch (intent.type) {
      case 'start_delivery': {
        setFeeInput(intent.feeText);
        setBatchCount(intent.count);
        // 修掉歷史 bug：HUD 觸發時不可依賴畫面上的 estTimeInput（可能尚未同步）。
        const minutes = Math.max(1, Math.round((Number(estTimeInput || 0) || 20) / Math.max(1, intent.count)));
        setEstTimeInput(String(minutes));
        startDeliveryWith({ fee: intent.feeText, count: intent.count, minutes });
        break;
      }
      case 'complete_leg':
        completeCurrentLeg();
        break;
      case 'open_add_on':
        setAddOnDraft({ feeInput: intent.feeText, count: intent.count });
        setTab('calculator');
        setActiveModal('addOn');
        break;
      case 'expand_full':
        // 自動精簡 → 點 HUD 展開回完整版，而不是跳回主程式。
        setHudAutoSimplified(false);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------- render
  const dayOrders = data.dayOrders;
  const dayTotal = data.dayTotal;

  return (
    <div className="app-shell bg-background">
      <header className="flex items-center justify-between px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">Delivery Assistant</p>
          <h1 className="text-lg font-black leading-tight">{APP_VERSION}</h1>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-border/70 bg-card px-3 py-1">
          <Gauge className="h-4 w-4 text-muted-foreground" />
          <span className="text-xs font-bold">{appState === 'running' ? '跑單中' : '待機'}</span>
        </div>
      </header>

      <main className="app-scroll px-3 pb-24">
        {tab === 'calculator' && appState !== 'running' && (
          <>
          <IdlePanel
            allowCalculatorScroll
            activeVehicle={activeVehicle}
            activePowerMode={activeVehicle?.powerMode ?? 'gas'}
            multiplierBaseFeeInput={multiplierBaseFeeInput}
            setMultiplierBaseFeeInput={setMultiplierBaseFeeInput}
            multiplier={multiplier}
            dayOrders={dayOrders}
            dayTotal={dayTotal}
            blacklistCheckInput={blacklistCheckInput}
            setBlacklistCheckInput={setBlacklistCheckInput}
            isBlacklisted={isBlacklisted}
            evalConfig={evalConfig}
            batchCount={batchCount}
            handleBatchCountChange={handleBatchCountChange}
            feeInput={feeInput}
            setFeeInput={setFeeInput}
            lowFeeWarning={idleEval.lowFeeWarning}
            estimatedKm={idleEval.estimatedKm}
            tripCost={idleEval.tripCost}
            netProfit={idleEval.netProfit}
            idleEval={{ hiddenDistanceFee: idleEval.hiddenDistanceFee }}
            activeVehicleVariableCostPerKm={variableCostPerKm}
            estTimeInput={estTimeInput}
            handleClearInputs={handleClearInputs}
            handleStartDelivery={handleStartDelivery}
          />
          <OfferSummary
            breakdownText={formatRewardBreakdown(idleEval)}
            legalMinApplied={Boolean(idleEval.legalMinApplied)}
            level={idleEval.level}
            minuteYield={idleEval.minuteYield}
            totalReward={Number(idleEval.totalReward ?? idleEval.netProfit + idleEval.tripCost)}
            rewardExcludingTip={Number(idleEval.rewardExcludingTip ?? idleEval.unscaledFee)}
            tipInput={tipInput}
            onTipChange={setTipInput}
            normalizeMoneyInput={normalizeMoneyInputDisplay}
            estTimeInput={estTimeInput}
            onEstTimeChange={setEstTimeInput}
          />
          </>
        )}

        {tab === 'calculator' && appState === 'running' && (
          <RunningPanel
            currentLegIndex={currentLegIndex}
            orders={orders}
            activeElapsedTime={runElapsedSeconds}
            onDeliverOrder={handleDeliverOrder}
            onEditOrder={handleEditOrder}
            onDeleteOrder={handleDeleteOrder}
            globalEvalLevel={idleEval.level}
            globalCpm={globalCpm}
            totalPlannedFee={totalPlannedFee}
            activeFee={activeOrder?.fee ?? 0}
            activeEstTime={activeOrder?.estTime ?? 0}
            gpsDistanceKm={runDistanceKm}
            globalNetPerKm={globalNetPerKm}
            distanceCorrectionEnabled={settings.distanceCorrectionEnabled}
            distanceResetUsed={distanceResetUsed}
            resetDistanceOnce={resetDistanceOnce}
            completedOrders={completedOrders}
            sharedRunElapsedSeconds={runElapsedSeconds}
            projectedRemainingSeconds={projectedRemainingSeconds}
            gpsStatusText={settings.gpsRecordEnabled ? 'GPS 記錄中' : 'GPS 已關閉'}
            runLowFeeWarning={idleEval.lowFeeWarning}
            runMinExpectedFee={calcMinExpectedFee(batchCount, multiplier, orderType)}
            pendingQueueCount={pendingQueueCount}
            openQueueTab={() => setTab('queue')}
            longPressConfirmEnabled={settings.longPressConfirmEnabled}
            handleCancelRun={handleCancelRun}
            setActiveModal={(value) =>
              setActiveModal(
                (typeof value === 'function' ? (value(activeModal) as string | null) : value) as ActiveModal
              )
            }
            isLastLeg={isLastLeg}
            handleLegCompleteWithUndo={handleLegCompleteWithUndo}
            handleLegComplete={handleLegComplete}
            pendingUndo={pendingUndo}
            undoNow={pendingUndo ? Math.max(0, pendingUndo.expiresAt - now) : 0}
            handleUndo={handleUndo}
          />
        )}

        {tab === 'queue' && (
          <QueueView
            appState={appState}
            runStateRef={runStateRef}
            onEditOrder={handleEditOrder}
            onDeleteOrder={handleDeleteOrder}
            onReorderOrder={handleReorderOrder}
            onDeliverOrder={handleDeliverOrder}
            onBackToCalculator={() => setTab('calculator')}
          />
        )}

        {tab === 'history' && (
          <HistoryView
            dayOrders={dayOrders}
            dayTotal={dayTotal}
            history={data.history}
            vehicles={data.vehicles}
            activeVehicleId={data.activeVehicleId}
            handleExportCSV={() => {
              void handleExportCSV();
            }}
            handleNewShift={handleNewShift}
            handleEditRun={handleEditRun}
            handleDeleteRun={handleDeleteRun}
            onlineSeconds={data.onlineSeconds}
            idleSeconds={data.idleSeconds}
            deliverySeconds={data.deliverySeconds}
            takeRateEnabled={settings.takeRateEnabled}
            takeRatePercent={takeRatePercent}
            recentTakeRatePercent={takeRatePercent}
            acceptedOfferCount={data.acceptedOfferCount}
            appearedOfferCount={data.appearedOfferCount}
            recentAcceptedOfferCount={data.acceptedOfferCount}
            recentAppearedOfferCount={data.appearedOfferCount}
            appState={appState}
            currentRunDistanceKm={runDistanceKm}
            dailySnapshots={data.dailySnapshots}
            monthlyMaintenanceCosts={data.monthlyMaintenanceCosts}
            setMonthlyMaintenanceCost={setMonthlyMaintenanceCost}
            handleClearPerformance={handleClearPerformance}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            appVersion={APP_VERSION}
            vehicles={data.vehicles}
            activeVehicleId={data.activeVehicleId}
            vehicleVariableCostPerKm={variableCostPerKm}
            onChangeActiveVehicle={(id) => patchData({ activeVehicleId: id })}
            onUpdateVehicle={(id, patch) =>
              patchData((prev) => ({
                vehicles: prev.vehicles.map((vehicle) => (vehicle.id === id ? { ...vehicle, ...patch } : vehicle)),
              }))
            }
            settings={settings}
            hudAutoSimplifyOptions={HUD_AUTO_SIMPLE_SECONDS_OPTIONS}
            onUpdateSettings={updateSettings}
            onResetShift={handleNewShift}
            onExportDailySnapshots={handleExportDailySnapshots}
            hudPreview={hudLayout}
            rulesVersion={rules.version}
            ruleOptions={RATE_RULES_OPTIONS.map((option) => ({ version: option.version, label: option.label }))}
            onChangeRules={(version) => {
              if (typeof window !== 'undefined') {
                try {
                  window.localStorage.setItem(RATE_RULES_STORAGE_KEY, version);
                } catch {
                  // Storage may be unavailable; the in-memory switch still applies.
                }
              }
              setRules(resolveRateRules(version));
            }}
          />
        )}
      </main>

      {appState !== 'running' && (
        <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 gap-1 border-t border-border/70 bg-background/95 px-2 pb-[calc(0.4rem+env(safe-area-inset-bottom))] pt-1 backdrop-blur">
          {(
            [
              { key: 'calculator' as TabKey, label: '算單', icon: Calculator },
              { key: 'queue' as TabKey, label: '佇列', icon: ClipboardList },
              { key: 'history' as TabKey, label: '戰績', icon: HistoryIcon },
              { key: 'settings' as TabKey, label: '設定', icon: SettingsIcon },
            ]
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-bold transition ${
                tab === key ? 'bg-primary/10 text-primary' : 'text-muted-foreground'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>
      )}

      {activeModal === 'addOn' && (
        <Modal title="夾單" onClose={() => setActiveModal(null)}>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">夾單金額</Label>
              <Input
                type="tel"
                inputMode="numeric"
                value={addOnDraft.feeInput}
                onChange={(event) =>
                  setAddOnDraft((prev) => ({ ...prev, feeInput: normalizeMoneyInputDisplay(event.target.value) }))
                }
                placeholder="輸入金額"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">單數</Label>
              <div className="grid grid-cols-3 gap-2">
                {[1, 2, 3].map((count) => (
                  <Button
                    key={count}
                    variant={addOnDraft.count === count ? 'default' : 'outline'}
                    className="h-10 rounded-xl font-bold"
                    onClick={() => setAddOnDraft((prev) => ({ ...prev, count }))}
                  >
                    {count} 單
                  </Button>
                ))}
              </div>
            </div>
            <Button
              className="h-11 w-full rounded-xl font-black"
              onClick={() => handleAddOnConfirm(addOnDraft.feeInput, addOnDraft.count)}
            >
              確認夾單
            </Button>
          </div>
        </Modal>
      )}

      {activeModal === 'change' && (
        <Modal title="找零計算" onClose={() => setActiveModal(null)}>
          <ChangeCalculator />
        </Modal>
      )}

      {activeModal === 'editOrder' && (
        <Modal title="編輯訂單" onClose={() => setActiveModal(null)}>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">金額</Label>
              <Input
                type="tel"
                inputMode="numeric"
                value={feeInput}
                onChange={(event) => setFeeInput(normalizeMoneyInputDisplay(event.target.value))}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">預估時間（分）</Label>
              <Input type="tel" inputMode="numeric" value={estTimeInput} onChange={(event) => setEstTimeInput(event.target.value)} />
            </div>
            <Button
              className="h-11 w-full rounded-xl font-black"
              onClick={() => {
                setOrders((prev) =>
                  prev.map((order, index) =>
                    index === currentLegIndex
                      ? { ...order, fee: Number(feeInput || 0), estTime: Number(estTimeInput || 0) }
                      : order
                  )
                );
                setActiveModal(null);
              }}
            >
              儲存修改
            </Button>
          </div>
        </Modal>
      )}

      <HudDebugPanel
        visible={hudDebugVisible}
        onClose={() => setHudDebugVisible(false)}
        native={isAndroidNative()}
        enabled={settings.hudEnabled}
        mode={hudMode}
        autoSimplified={hudAutoSimplified}
        accepted={hudDiagnostics.accepted}
        dropped={hudDiagnostics.dropped}
        lastRaw={hudDiagnostics.lastRaw}
        lastIntent={hudDiagnostics.lastIntent}
        rulesVersion={rules.version}
        hudSizeDp={hudLayout}
        appState={appState}
        onForceRefresh={() => setHudAutoSimplified(false)}
      />
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3" onClick={onClose}>
      <Card className="w-full max-w-md border-border/70 bg-card" onClick={(event) => event.stopPropagation()}>
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black">{title}</h2>
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          {children}
        </CardContent>
      </Card>
    </div>
  );
}

function ChangeCalculator() {
  const [price, setPrice] = useState('');
  const [paid, setPaid] = useState('');
  const priceValue = Number(price || 0);
  const paidValue = Number(paid || 0);
  const change = paidValue - priceValue;
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs font-semibold">應收金額</Label>
        <Input type="tel" inputMode="numeric" value={price} onChange={(event) => setPrice(normalizeMoneyInputDisplay(event.target.value))} />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs font-semibold">實收金額</Label>
        <Input type="tel" inputMode="numeric" value={paid} onChange={(event) => setPaid(normalizeMoneyInputDisplay(event.target.value))} />
      </div>
      <div className="rounded-xl border border-border/70 bg-muted/40 p-3 text-center">
        <p className="text-[11px] font-semibold text-muted-foreground">應找金額</p>
        <p className={`mt-1 text-2xl font-black ${change < 0 ? 'text-destructive' : 'text-foreground'}`}>
          ${Number.isFinite(change) ? change.toFixed(2) : '0.00'}
        </p>
      </div>
    </div>
  );
}

function bool(value: unknown): boolean {
  return value === true;
}

function haversineMeters(a: GeolocationCoordinates, b: GeolocationCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadius = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}
