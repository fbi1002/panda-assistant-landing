'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Bike, Calculator, ClipboardList, Gauge, History as HistoryIcon, MessageSquare, Settings as SettingsIcon, X } from 'lucide-react';

import { IdlePanel } from '@/features/delivery/main/components/views/IdlePanel';
import { RunningPanel } from '@/features/delivery/main/components/views/RunningPanel';
import dynamic from 'next/dynamic';
import type { MessageTemplateDraft } from '@/features/delivery/main/components/views/MessagesView';

// 非首屏分頁與除錯面板改為動態載入，避免啟動時就解析 dnd-kit 與次要分頁，大幅縮小首屏 JS。
const QueueView = dynamic(
  () => import('@/features/delivery/main/components/QueueView').then((m) => m.QueueView),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 text-center text-sm text-muted-foreground">載入送單清單中…</div>
    ),
  }
);
const HistoryView = dynamic(
  () =>
    import('@/features/delivery/main/components/views/HistoryView').then((m) => m.HistoryView),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 text-center text-sm text-muted-foreground">載入戰績中…</div>
    ),
  }
);
const SettingsView = dynamic(
  () =>
    import('@/features/delivery/main/components/views/SettingsView').then((m) => m.SettingsView),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 text-center text-sm text-muted-foreground">載入設定中…</div>
    ),
  }
);
const VehicleMaintenanceView = dynamic(
  () =>
    import('@/features/delivery/main/components/views/VehicleMaintenanceView').then(
      (m) => m.VehicleMaintenanceView
    ),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 text-center text-sm text-muted-foreground">載入車輛保養中…</div>
    ),
  }
);
const MessagesView = dynamic(
  () =>
    import('@/features/delivery/main/components/views/MessagesView').then((m) => m.MessagesView),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 text-center text-sm text-muted-foreground">載入訊息範本中…</div>
    ),
  }
);
const HudDebugPanel = dynamic(
  () => import('@/features/delivery/main/hud/HudDebugPanel').then((m) => m.HudDebugPanel),
  { ssr: false }
);
import { OfferSummary } from '@/features/delivery/main/components/views/OfferSummary';
import { UndoBar } from '@/features/delivery/main/components/views/UndoBar';

import {
  DATA_KEY,
  LEGACY_AGE_KEYS,
  LEGACY_DATA_KEY,
  RUN_SNAPSHOT_KEY,
  RUN_SNAPSHOT_MAX_AGE_MS,
} from '@/features/delivery/main/lib/storage-keys';
import {
  DEFAULT_MESSAGE_TEMPLATES,
  resolveMessageTemplates,
} from '@/features/delivery/main/lib/message-templates';
import { resolveRestoredRunTiming } from '@/features/delivery/main/lib/run-snapshot';
import { formatFeeInputHint, parseFeeInput } from '@/features/delivery/main/lib/fee-input';
import { computeFeePresets, computeFeePresetStats } from '@/features/delivery/main/lib/fee-presets';
import { inferTip } from '@/features/delivery/main/lib/tip-inference';
import { CentsInput } from '@/features/delivery/main/components/CentsInput';
import { buildUndoRestore } from '@/features/delivery/main/lib/undo-restore';
import { normalizeEstimateSource, nextSourceOnTypedInput, shouldRefreshFeeEstimate, type EstimateSource } from '@/features/delivery/main/lib/estimate-source';
import {
  summarizeDay,
  syncDailySnapshotsFromRuns,
  toTaipeiDateKey,
} from '@/features/delivery/main/lib/archive-date';
import {
  buildBackupFileName,
  buildBackupJson,
  mergeDailySnapshots,
  mergeHistoryRuns,
  parseBackupJson,
} from '@/features/delivery/main/lib/backup-utils';
import {
  advanceLeg,
  buildSyncStatePayload,
  countPendingAfter,
  isLastUnfinishedLeg,
  markOrderCompleted,
  normalizeLegIndex,
  selectOrderLeg,
} from '@/features/delivery/main/lib/leg-progress';
import {
  calcBaseCost,
  calcMinExpectedFee,
  calcMultiplier,
  describeOfferLevel,
  evaluateOfferForVehicle,
  resolveOrderType,
} from '@/features/delivery/main/lib/offer-evaluation';
import {
  RATE_RULES_OPTIONS,
  RATE_RULES_STORAGE_KEY,
  calcOrderPayout,
  minimumBasicRewardForOrder,
  resolveRateRules,
  resolveRuleVersionFromStorage,
} from '@/features/delivery/main/lib/rate-rules';
import {
  DEFAULT_ACCEPT_OFFSET_SECONDS,
  createHudActionDeduper,
  decideHudIntent,
  parseStartDeliveryDraft,
  parseHudAction,
  shouldScheduleAutoSimplify,
} from '@/features/delivery/main/hud/hud-controller';
import {
  calcGlobalCpm,
  calcPlannedFee,
  calcPlannedMinutes,
  calcRemainingSeconds,
  calcTakeRatePercent,
} from '@/features/delivery/main/lib/metrics';
import {
  calcVehicleVariableCostPerKm,
  clampUIScalePercent,
  getVehicleDisplayName,
  resolveVehicleSelection,
  toDateKeyFromDate,
  UI_SCALE_OPTIONS,
} from '@/features/delivery/main/lib/settings-utils';
import {
  buildDailySnapshotCsv,
  buildDailySnapshotFileName,
  applyRunEdit,
  buildRunBreakdown,
  buildHistoryCsv,
  buildHistoryCsvFileName,
  clampBatchCount,
  createOrder,
  formatRunTimeLabel,
  resolveAddOnModalDefaults,
  updateBreakdownOrderFee,
  updateBreakdownOrderFees,
  splitFeeAcrossOrders,
} from '@/features/delivery/main/lib/run-utils';
import { describeTimeEstimateBasis, estimateMinutesFromFee, estimateP80Minutes, estimateP90Minutes, storeTimeRatio } from '@/features/delivery/main/lib/time-estimate';
import { COMMON_STORES, STORE_TIME_RATIO } from '@/features/delivery/main/lib/estimate-model';
import { type AddOnRoute } from '@/features/delivery/main/lib/add-on-advice';
import { AddOnAdviceCard } from '@/features/delivery/main/components/views/AddOnAdviceCard';
import {
  addAppStateListener,
  addHudListener,
  checkOverlayPermission,
  requestOverlayPermission,
  requestBatteryExemption,
  getEngineSnapshot,
  getHudEditorDraft,
  getHudDockSide,
  listPendingRuns,
  ackPendingRun,
  runEngineCommand,
  saveHudEditorDraft,
  reportEvent,
  resetEngineState,
  buildHudUpdatePayload,
  consumeHudAction,
  hideHud,
  isAndroidNative,
  CsvExport,
  updateHud,
} from '@/features/delivery/main/lib/native-plugins';
import type {
  HudAction as QueuedHudAction,
  HudPayloadSeed,
} from '@/features/delivery/main/lib/native-plugins';
import {
  calcHudLayout,
  HUD_AUTO_SIMPLE_SECONDS_OPTIONS,
} from '@/features/delivery/main/lib/hud-layout';
import type {
  DailySnapshot,
  DeliveryAppState,
  MessageTemplate,
  OldRun,
  Order,
  PendingUndoAction,
  Run,
  VehicleId,
  VehicleProfile,
} from '@/features/delivery/main/types';
import { APP_VERSION } from '@/features/delivery/app-version';

type TabKey = 'calculator' | 'queue' | 'messages' | 'vehicles' | 'history' | 'settings';
type ActiveModal = 'addOn' | 'change' | 'editOrder' | null;

type HudMode = 'full' | 'simple';
const taipeiDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
});

interface AppSettings {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  longPressConfirmEnabled: boolean;
  /** 預設接單秒數（10/20/30）：服務期間要從接單起算，起始時間往回推這麼多秒。 */
  /** 加單建議的目標元/分（使用者指定 4.1）。 */
  addOnTargetPerMinute: number;
  /** 加單建議可容許的稀釋百分比（15 = 15%）。 */
  addOnDilutionPercent: number;
  /** HUD 不透明度（40–100）；100 = 完全不透明。 */
  hudOpacityPercent: number;
  hudDockSide: 'left' | 'right';
  takeRateEnabled: boolean;
  hudEnabled: boolean;
  hudMode: HudMode;
  hudSizePercent: number;
  hudAutoSimplifySeconds: number;
  dailyGoal: number;
  blacklist: string[];
  uiScalePercent: number;
  /** 白色主題（與白色熊貓介面一致）；false = 純黑主題。 */
  lightTheme: boolean;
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
  /** 訊息範本（舊版 panda_data_v28.messageTemplates 的同一份資料）。 */
  messageTemplates: MessageTemplate[];
}

interface RunSnapshot {
  orders: Order[];
  currentLegIndex: number;
  startTime: number;
  distanceKm: number;
  distanceResetUsed: boolean;
  hasGpsFix?: boolean;
  savedAt: number;
  /** 存檔當下已累計秒數；新式快照才有（舊資料用 savedAt − startTime 推算）。 */
  elapsedSeconds?: number;
  feeInput: string;
  estTimeInput: string;
  /** 預估時間來源；沒存到就當自動。manual 代表使用者改過，重開後也不該被自動覆蓋。 */
  estTimeSource?: EstimateSource;
  batchCount: number;
}

/**
 * 戰績存檔狀態。
 * saving ＝ 已寫進記憶體、等確認落地；這段時間跑單資料還留在畫面上，不能先清。
 */
type SaveStatus = 'idle' | 'saving' | 'error';

const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  vibrationEnabled: true,
  longPressConfirmEnabled: true,
  addOnTargetPerMinute: 4.1,
  addOnDilutionPercent: 15,
  hudOpacityPercent: 100,
  hudDockSide: 'right',
  takeRateEnabled: true,
  hudEnabled: false,
  hudMode: 'full',
  hudSizePercent: 100,
  // 預設 20 秒：展開完整版後會自己收回精簡版（0 = 不自動收回）。
  hudAutoSimplifySeconds: 20,
  dailyGoal: 2000,
  blacklist: [],
  /** 介面與字體縮放（%）：套用在 <html> font-size，Tailwind 的 rem 會一起放大。 */
  uiScalePercent: 100,
  lightTheme: false,
};

const createDefaultData = (): PersistedData => ({
  ...resolveVehicleSelection(),
  history: [],
  dailySnapshots: [],
  monthlyMaintenanceCosts: {},
  settings: DEFAULT_SETTINGS,
  dayDate: toTaipeiDateKey(Date.now()),
  dayOrders: 0,
  dayTotal: 0,
  onlineSeconds: 0,
  idleSeconds: 0,
  deliverySeconds: 0,
  acceptedOfferCount: 0,
  appearedOfferCount: 0,
  messageTemplates: DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item })),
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

/**
 * 寫入 localStorage。
 *
 * 回傳「到底有沒有寫進去」——這件事以前被吞掉，導致配額爆掉時
 * 畫面照樣清空、使用者以為存好了，實際上戰績根本沒落地。
 * 呼叫端（尤其是完成配送的存檔流程）必須看回傳值決定要不要清資料。
 */
const writeJson = (key: string, value: unknown): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Quota / 隱私模式：記憶體照常運作，但呼叫端要知道失敗了。
    return false;
  }
};

/** 目標每分鐘收入（元/分）的儲存鍵；取代專法下已失效的「倍率」。 */
const TARGET_PER_MINUTE_KEY = 'panda-helper:target-per-minute';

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
  /**
   * estTimeInput 的來源。'manual' 一旦成立，自動帶入（改金額／換店家）就不能再覆蓋它，
   * 換新的一單才恢復自動 —— 這是「人工優先」原則的落點。
   */
  const [estTimeSource, setEstTimeSource] = useState<EstimateSource>('history');
  /**
   * 編輯中的訂單索引。
   * 舊版編輯框只記金額/時間，存檔時寫死 currentLegIndex ——
   * 從佇列點第 2 單的「編輯」，改到的其實是第 1 單（金額被別人的數字覆蓋）。
   */
  const [editingOrderIndex, setEditingOrderIndex] = useState<number | null>(null);
  const [batchCount, setBatchCount] = useState(1);
  const [multiplierBaseFeeInput, setMultiplierBaseFeeInput] = useState('');
  /**
   * 目標每分鐘收入（元/分）：取代專法下已失效的「倍率」欄。
   * 預設 4.5 高於法定地板 4.0833，低於地板時 UI 會標紅提醒。
   */
  const [targetPerMinute, setTargetPerMinute] = useState(4.5);
  const [blacklistCheckInput, setBlacklistCheckInput] = useState('');
  /** 訊息頁的單號：照原輸入保留前導零與英數字，不做數字正規化。 */
  const [messageOrderNumber, setMessageOrderNumber] = useState('');

  const [orders, setOrders] = useState<Order[]>([]);
  const [currentLegIndex, setCurrentLegIndex] = useState(0);
  const [runStartTime, setRunStartTime] = useState(0);
  const [runDistanceKm, setRunDistanceKm] = useState(0);
  const [hasGpsFix, setHasGpsFix] = useState(false);
  const [distanceResetUsed, setDistanceResetUsed] = useState(false);
  const [pendingUndo, setPendingUndo] = useState<PendingUndoAction | null>(null);
  /**
   * 存檔狀態機：idle → saving →（寫入成功）clear → idle；（失敗）error。
   *
   * 為什麼要有這個：完成配送時如果先把畫面清掉、之後寫 localStorage 才失敗，
   * 資料就同時從記憶體與磁碟消失，使用者完全不會發現（戰績少一趟）。
   * 所以「清畫面」必須排在「確認寫入成功」之後，失敗時資料留在畫面上等重試。
   */
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  /** 寫入成功後才要執行的收尾動作（清跑單狀態、進結算頁）。 */
  const pendingFinalizeRef = useRef<(() => void) | null>(null);
  /** 最近一次要寫進磁碟的資料；存檔失敗時靠它重試。 */
  const dataRef = useRef<PersistedData | null>(null);
  const saveRetryTimerRef = useRef<number | null>(null);
  /** 待 localStorage 確認寫入成功後才通知原生移除的 outbox 鍵清單。 */
  const pendingAckRunKeysRef = useRef<string[]>([]);
  /** 台北時區的今日日期鍵（每分鐘 + 回前景自動更新，跨午夜同步重置首頁與歸檔）。 */
  const [todayDateKey, setTodayDateKey] = useState<string>(() => toTaipeiDateKey(Date.now()));
  /** 最近採用的原生引擎 revision（隨 payload 帶回原生，防遲到舊 payload 把 HUD 拉回跑單）。 */
  const [engineRevision, setEngineRevision] = useState(0);
  /** 主頁夾單 Modal 是否已由使用者手動修改分鐘（為 true 時改金額不得覆蓋）。 */
  const [addOnMinutesManual, setAddOnMinutesManual] = useState(false);
  /** 靜態店家字典是否已送給原生 HUD（每趟背景期僅需送一次，避免每秒重複序列化）。 */
  const hudDictionariesSentRef = useRef(false);
  const [addOnDraft, setAddOnDraft] = useState<{ feeInput: string; count: number; minutes: string }>({
    // 使用者指定：夾單預設 1 單、45 元、11 分（45 元＝專法地板，11 分內都是 45）。
    // CentsInput 是「末兩位為分」遮罩：45 元要寫 '4500'（寫 '45' 會顯示成 $0.45）。
    feeInput: '4500',
    count: 1,
    minutes: '11',
  });
  /** 加單是順路（時間重疊）還是繞路（整段加上去）；預設順路。 */
  // 2026-11-23 使用者要求移除「路線」選項：一律視為順路（最保守，不會把新單時間整段加上去）。
  const addOnRoute: AddOnRoute = 'straight';
  /** HUD 夾單帶入的逐單金額（多筆時使用，沒有就依總額平均拆分）。 */
  const [addOnFees, setAddOnFees] = useState<number[] | null>(null);
  const [hudAutoSimplified, setHudAutoSimplified] = useState(false);

  // 專法規則版本：設定頁可切換 legacy / act-20260721，選擇存進 localStorage。
  const [rules, setRules] = useState(() => resolveRateRules(resolveRuleVersionFromStorage()));
  // 小費（專法第 2 條：不計入報酬、不計入評級）。
  const [tipInput, setTipInput] = useState('');
  const [bonusInput, setBonusInput] = useState('');
  const [orderTimeInputs, setOrderTimeInputs] = useState<string[]>([]);

  // HUD 診斷：只在 ?hudDebug=1 時顯示面板。
  const [hudDebugVisible, setHudDebugVisible] = useState(false);
  const [hudDiagnostics, setHudDiagnostics] = useState({
    accepted: 0,
    dropped: 0,
    lastRaw: '',
    lastIntent: '',
  });
  const [isBackground, setIsBackground] = useState(false);
  // 精簡泡泡點一下 → 暫時展開完整版（不改使用者原本的「精簡」設定）。
  const [hudForcedFull, setHudForcedFull] = useState(false);
  /**
   * 展開後的「閒置自動回精簡」計時器。
   * 使用者回報：按夾單（HUD 編輯器）之後也會被縮回精簡版 —— 因為原本是一次性固定計時。
   * 改成每次有任何 HUD 動作就重置；開啟編輯器時直接暫停，等動作結束再重新計時。
   */
  const hudCollapseTimerRef = useRef<number | null>(null);
  const cancelHudCollapse = useCallback(() => {
    if (hudCollapseTimerRef.current !== null) {
      window.clearTimeout(hudCollapseTimerRef.current);
      hudCollapseTimerRef.current = null;
    }
  }, []);
  const scheduleHudCollapse = useCallback((seconds: number) => {
    cancelHudCollapse();
    hudCollapseTimerRef.current = window.setTimeout(() => {
      hudCollapseTimerRef.current = null;
      setHudForcedFull(false);
      setHudAutoSimplified(true);
    }, Math.max(5, seconds) * 1000);
  }, [cancelHudCollapse]);
  const [hudPermission, setHudPermission] = useState<boolean | null>(null);
  const [hudError, setHudError] = useState(false);
  const handleHudActionRef = useRef<(event: QueuedHudAction) => void>(() => {});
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
    const savedRun = readJson<RunSnapshot>(RUN_SNAPSHOT_KEY);
    const nowMs = Date.now();
    // 快照原本只存 startTime，App 關閉期間會被算進工時（實測隔 3 小時顯示 191 分）。
    // 還原時把 startTime 平移到「now − 已累計秒數」，關閉期間不計入。
    const restoredTiming = savedRun
      ? resolveRestoredRunTiming(
          {
            startTime: savedRun.startTime ?? 0,
            savedAt: savedRun.savedAt ?? 0,
            elapsedSeconds: savedRun.elapsedSeconds,
          },
          nowMs,
          RUN_SNAPSHOT_MAX_AGE_MS
        )
      : null;
    const snapshot = savedRun && Array.isArray(savedRun.orders) && savedRun.orders.length > 0
      && restoredTiming !== null && !restoredTiming.expired ? savedRun : null;
    const stored = readJson<PersistedData>(DATA_KEY) ?? readJson<PersistedData>(LEGACY_DATA_KEY);
    if (stored) {
      const merged: PersistedData = {
        ...createDefaultData(),
        ...stored,
        settings: { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) },
        ...resolveVehicleSelection(
          Array.isArray(stored.vehicles) ? stored.vehicles : undefined,
          stored.activeVehicleId,
          snapshot !== null,
        ),
      };
      const todayKey = toTaipeiDateKey(nowMs);
      merged.dailySnapshots = syncDailySnapshotsFromRuns(
        merged.history,
        merged.dailySnapshots,
        todayKey,
        nowMs
      );
      const todayStats = summarizeDay(merged.history as Run[], todayKey);
      merged.dayDate = todayKey;
      merged.dayOrders = todayStats.orderCount;
      merged.dayTotal = todayStats.grossIncome;
      // 訊息範本遷移：
      //   1. panda_data_v28.messageTemplates 有陣列就沿用（含使用者刪到空陣列）。
      //   2. 沒有欄位才依序往回找舊 key（v27～v22）裡的同名欄位。
      //   3. 都找不到（真正的新安裝）才補新版預設，且只在這次補一次。
      const legacyTemplates = (() => {
        for (const key of LEGACY_AGE_KEYS) {
          const raw = readJson<{ messageTemplates?: unknown }>(key);
          if (raw && Array.isArray(raw.messageTemplates)) return raw.messageTemplates;
        }
        return null;
      })();
      merged.messageTemplates = resolveMessageTemplates(
        (stored as { messageTemplates?: unknown }).messageTemplates,
        legacyTemplates
      );
      setData(merged);
    }
    if (snapshot) {
      /**
       * 逐單時間也要一起平移。
       * 服務分鐘＝「完成 − acceptedAt」，若只平移整趟 startTime、逐單 acceptedAt 不動，
       * App 關掉的整晚會直接算進每一單的服務時間 → 法定下限被高估（實測會多算好幾小時）。
       */
      const delta = restoredTiming && snapshot.startTime
        ? restoredTiming.startTime - snapshot.startTime
        : 0;
      const restoredOrders = delta === 0
        ? snapshot.orders
        : snapshot.orders.map((order) => ({
            ...order,
            startTime: typeof order.startTime === 'number' ? order.startTime + delta : order.startTime,
            acceptedAt: typeof order.acceptedAt === 'number' ? order.acceptedAt + delta : order.acceptedAt,
          }));
      setOrders(restoredOrders);
      setCurrentLegIndex(snapshot.currentLegIndex ?? 0);
      setRunStartTime(restoredTiming ? restoredTiming.startTime : snapshot.startTime ?? Date.now());
      setRunDistanceKm(snapshot.distanceKm ?? 0);
      setHasGpsFix(snapshot.hasGpsFix ?? (snapshot.distanceKm ?? 0) > 0);
      setDistanceResetUsed(bool(snapshot.distanceResetUsed));
      setFeeInput(snapshot.feeInput ?? '');
      setEstTimeInput(snapshot.estTimeInput ?? '');
      setEstTimeSource(normalizeEstimateSource(snapshot.estTimeSource));
      setBatchCount(clampBatchCount(snapshot.batchCount ?? 1));
      setAppState('running');
    }
    setHydrated(true);
  }, []);

  // ------------------------------------------------------------------ persist
  // 記住上一次「已成功寫入」的 data 參考：saveStatus 切回 idle 時不再對同一份 data 重複寫碟。
  const lastSavedDataRef = useRef<PersistedData | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    dataRef.current = data;
    // 關鍵資料零延遲：跑單收尾（pendingFinalize）或待對帳 ack 存在時，必須立刻同步落盤。
    const critical =
      pendingFinalizeRef.current !== null || pendingAckRunKeysRef.current.length > 0;
    // 同一份 data 僅因 saveStatus 切換而重跑（非 error）：跳過重複寫入。
    if (!critical && saveStatus !== 'error' && lastSavedDataRef.current === data) return;

    const persistNow = () => {
      const ok = writeJson(DATA_KEY, dataRef.current);
      if (!ok) {
        setSaveStatus('error');
        return;
      }
      lastSavedDataRef.current = dataRef.current;
      if (saveStatus === 'error') setSaveStatus('idle');
      if (pendingAckRunKeysRef.current.length > 0) {
        const keysToAck = pendingAckRunKeysRef.current.splice(0);
        for (const runKey of keysToAck) {
          void ackPendingRun(runKey);
        }
      }
      const finalize = pendingFinalizeRef.current;
      if (finalize) {
        // 只有確認寫進磁碟了，才允許清掉畫面上的跑單資料。
        pendingFinalizeRef.current = null;
        if (saveRetryTimerRef.current !== null) {
          window.clearTimeout(saveRetryTimerRef.current);
          saveRetryTimerRef.current = null;
        }
        setSaveStatus('idle');
        finalize();
      } else if (saveStatus === 'saving') {
        setSaveStatus('idle');
      }
    };

    if (critical) {
      persistNow();
      return;
    }
    // 一般狀態變更：300ms 防抖後寫入，降低 WebView 主執行緒高頻寫碟開銷。
    const timer = window.setTimeout(persistNow, 300);
    return () => window.clearTimeout(timer);
  }, [data, hydrated, saveStatus]);

  // 切背景／關頁防遺失：data 與上次成功寫入不同時立即 flush。
  useEffect(() => {
    if (!hydrated) return;
    const flushIfDirty = () => {
      if (dataRef.current && dataRef.current !== lastSavedDataRef.current) {
        if (writeJson(DATA_KEY, dataRef.current)) {
          lastSavedDataRef.current = dataRef.current;
        }
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) flushIfDirty();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flushIfDirty);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flushIfDirty);
    };
  }, [hydrated]);

  // 台北時區跨午夜自動換日 + 自動將過往日期歸檔到 dailySnapshots。
  useEffect(() => {
    if (!hydrated) return;
    const checkDateRollover = () => {
      const nextKey = toTaipeiDateKey(Date.now());
      if (!nextKey) return;
      setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
    };
    checkDateRollover();
    const timer = window.setInterval(checkDateRollover, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkDateRollover();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated || !todayDateKey) return;
    setData((prev) => {
      const nextSnapshots = syncDailySnapshotsFromRuns(
        prev.history,
        prev.dailySnapshots,
        todayDateKey,
        Date.now()
      );
      const todayStats = summarizeDay(prev.history as Run[], todayDateKey);
      const sameSnapshots =
        nextSnapshots.length === prev.dailySnapshots.length &&
        nextSnapshots.every((s, idx) => s === prev.dailySnapshots[idx]);
      if (
        prev.dayDate === todayDateKey &&
        prev.dayOrders === todayStats.orderCount &&
        prev.dayTotal === todayStats.grossIncome &&
        sameSnapshots
      ) {
        return prev;
      }
      return {
        ...prev,
        dayDate: todayDateKey,
        dayOrders: todayStats.orderCount,
        dayTotal: todayStats.grossIncome,
        dailySnapshots: nextSnapshots,
      };
    });
  }, [hydrated, todayDateKey]);

  // 目標每分鐘收入：使用者的個人門檻，單獨存放（不隨資料快照走）
  useEffect(() => {
    const stored = readJson<number>(TARGET_PER_MINUTE_KEY);
    if (typeof stored === 'number' && Number.isFinite(stored) && stored > 0) setTargetPerMinute(stored);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeJson(TARGET_PER_MINUTE_KEY, targetPerMinute);
  }, [targetPerMinute, hydrated]);

  // 介面與字體縮放：Tailwind 以 rem 為單位，調整 <html> font-size 就會整體放大縮小
  // （含間距與按鈕高度），避免出現「字變大但按鈕沒變」的破版。
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.fontSize = `${clampUIScalePercent(settings.uiScalePercent)}%`;
  }, [settings.uiScalePercent]);

  useEffect(() => {
    if (!hydrated) return;
    if (appState !== 'running' || orders.length === 0) {
      if (typeof window !== 'undefined') window.localStorage.removeItem(RUN_SNAPSHOT_KEY);
      return;
    }
    const saveSnapshot = () => {
      const snapshot: RunSnapshot = {
        orders,
        currentLegIndex,
        startTime: runStartTime,
        distanceKm: runDistanceKm,
        distanceResetUsed,
        hasGpsFix,
        savedAt: Date.now(),
        elapsedSeconds: Math.max(0, Math.round((Date.now() - runStartTime) / 1000)),
        feeInput,
        estTimeInput,
        estTimeSource,
        batchCount,
      };
      writeJson(RUN_SNAPSHOT_KEY, snapshot);
    };
    saveSnapshot();
    // 跑單中每 15 秒刷新 savedAt / elapsedSeconds：若只在狀態變更時寫入，
    // 長時間沒換站的話 elapsedSeconds 會停在起跑那一刻（實測：跑 6 秒被停，還原後歸零）。
    const timer = window.setInterval(saveSnapshot, 15000);
    return () => window.clearInterval(timer);
  }, [hydrated, appState, orders, currentLegIndex, runStartTime, runDistanceKm, distanceResetUsed, hasGpsFix, feeInput, estTimeInput, estTimeSource, batchCount]);

  // 關閉頁面／切到背景時立刻寫入快照：React 的 effect 可能還沒跑到就被系統砍掉
  // （Codex 稽核時觀察到「輸入後立刻 ADB 強制停止」偶爾掉資料）。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const flush = () => {
      if (appState !== 'running' || orders.length === 0) return;
      const elapsedSeconds = Math.max(0, Math.round((Date.now() - runStartTime) / 1000));
      writeJson(RUN_SNAPSHOT_KEY, {
        orders,
        currentLegIndex,
        startTime: runStartTime,
        distanceKm: runDistanceKm,
        distanceResetUsed,
        hasGpsFix,
        savedAt: Date.now(),
        elapsedSeconds,
        feeInput,
        estTimeInput,
        estTimeSource,
        batchCount,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [appState, orders, currentLegIndex, runStartTime, runDistanceKm, distanceResetUsed, hasGpsFix, feeInput, estTimeInput, estTimeSource, batchCount]);

  // -------------------------------------------------------------- clock/undo
  // 秒級跳動（跑單計時、復原倒數）已下放到 RunningPanel／QueueView／UndoBar／AddOnAdviceCard
  // 各自的 useNow()，page 不再持有 now state → 跑單中不再每秒重繪整頁（3000+ 行 JSX）。
  useEffect(() => {
    if (!pendingUndo) return;
    const ms = Math.max(0, pendingUndo.expiresAt - Date.now());
    const timer = window.setTimeout(() => setPendingUndo(null), ms);
    return () => window.clearTimeout(timer);
  }, [pendingUndo]);

  // ---------------------------------------------------------------- GPS track
  // 2026-11-16 使用者決定：取消 GPS 記錄（專法報酬不看里程，且每次跑單都會彈定位權限）。
  // 這裡不再啟動 watchPosition；距離固定 0，舊紀錄的 distanceKm 欄位仍保留相容。

  // ------------------------------------------------------------------ derived
  const feeValue = parseFeeInput(feeInput);
  const estMinutes = Number(estTimeInput || 0);
  const multiplierBaseFee = Number(multiplierBaseFeeInput || 0);
  const orderType = resolveOrderType(batchCount);
  const tipAmount = Number(tipInput || 0);
  const quotedReward = rules.excludeTipsFromReward ? Math.max(0, feeValue - tipAmount) : feeValue;
  const multiplier = calcMultiplier(quotedReward, multiplierBaseFee > 0 ? multiplierBaseFee : calcBaseCost(orderType, batchCount, rules), rules);
  // 服務日期只在跨日變（todayDateKey 由上面 60 秒的換日 effect 維護），不依賴秒級時鐘。
  const serviceDate = taipeiDate.format(Date.now());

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
          tipAmount,
          bonusFee: bonusInput === '' ? undefined : Number(bonusInput),
          serviceDate,
          orderServiceSeconds: batchCount > 1
            ? Array.from({ length: batchCount }, (_, index) => {
                const typed = orderTimeInputs[index]?.trim();
                if (typed) return Number(typed) * 60;
                /**
                 * 沒逐筆填時間時，**每一單都用整趟 ETA**（疊單的服務期間是重疊的）。
                 * 2026-11-22 修正：原本用「總時間 ÷ 單數」，2 疊單 20 分會變成每單 10 分、
                 * 兩單都撞 45 元地板 → 下限顯示 90 元，但實際是 163 元（少 53 元）。
                 */
                return estMinutes > 0 ? estMinutes * 60 : Number.NaN;
              })
            : undefined,
        },
        activeVehicle,
        rules
      ),
    [feeValue, estMinutes, batchCount, orderType, multiplier, activeVehicle, tipAmount, bonusInput, orderTimeInputs, serviceDate, rules]
  );

  const evalConfig = useMemo(() => {
    const described = describeOfferLevel(idleEval.level, idleEval.highRiskAddon, rules);
    switch (idleEval.level) {
      case 'good':
        return { title: described.title, subtitle: described.hint, textColor: 'text-[#bff0d5]', bgColor: 'bg-[#19352a]' };
      case 'consider':
        return { title: described.title, subtitle: described.hint, textColor: 'text-[#ffe0a5]', bgColor: 'bg-[#3c3021]' };
      case 'reject':
        return { title: described.title, subtitle: described.hint, textColor: 'text-[#ffb5b5]', bgColor: 'bg-[#46252e]' };
      default:
        return { title: described.title, subtitle: described.hint, textColor: 'text-foreground', bgColor: 'bg-muted' };
    }
  }, [idleEval, rules]);

  const isBlacklisted = useMemo(() => {
    const needle = blacklistCheckInput.trim();
    if (!needle) return false;
    return settings.blacklist.some((entry) => entry && needle.includes(entry));
  }, [blacklistCheckInput, settings.blacklist]);

  const activeOrder = orders[currentLegIndex] ?? null;
  const completedOrders = useMemo(() => orders.filter((order) => order.status === 'completed'), [orders]);
  /**
   * 「最後一單」不能用索引判斷。
   *
   * 夾單時使用者可能先在佇列（或新的逐單列表）把「後面那一單」標成已送達，
   * 舊寫法 `currentLegIndex >= orders.length - 1` 會讓這一趟永遠結束不了：
   * 最後一單明明已經完成，卻還要再按一次「完成配送」才會進 summary；
   * 而且按下去時 `activeOrder` 已經是 completed，結算金額是 0（實機回報）。
   * 改成語意判斷：後面還有沒有「未完成」的單。
   */
  const isLastLeg = isLastUnfinishedLeg(orders, currentLegIndex);
  const totalPlannedFee = useMemo(() => calcPlannedFee(orders), [orders]);
  const plannedMinutes = useMemo(() => calcPlannedMinutes(orders), [orders]);
  const globalCpm = useMemo(() => calcGlobalCpm(totalPlannedFee, plannedMinutes), [totalPlannedFee, plannedMinutes]);
  /**
   * 本單起算時間（疊單＝整趟起點；夾單＝該單 acceptedAt）。交給 RunningPanel 自己用 useNow 算秒數，
   * page 不再訂閱秒級時鐘。
   */
  const activeStartedAt = activeOrder
    ? activeOrder.acceptedAt || activeOrder.startTime || runStartTime
    : runStartTime;
  const runElapsedSecondsLive = () =>
    appState === 'running' && runStartTime ? Math.max(0, (Date.now() - runStartTime) / 1000) : 0;

  const projectedRemainingSeconds = useMemo(() => calcRemainingSeconds(orders, currentLegIndex), [orders, currentLegIndex]);
  // 專法報酬只看時間，不再計算「每公里淨利」（距離僅作 GPS 記錄）。
  /*
   * 「待送佇列」的數量要用「還沒完成」來算，不是「索引差」。
   * 舊寫法 orders.length - currentLegIndex - 1 在「先完成後面那單」之後會多算，
   * 畫面會說「還有 1 單」但其實只剩目前這一單，使用者會以為卡住。
   */
  const pendingQueueCount = countPendingAfter(orders, currentLegIndex);

  const takeRatePercent = calcTakeRatePercent(data.acceptedOfferCount, data.appearedOfferCount);

  // 戰績頁期間對照：預估 vs 實際 vs 平台補差額（來自 Run.estimatedReward / actualReward / payoutAdjustment）
  const periodSummary = useMemo(() => {
    let estimated = 0;
    let actual = 0;
    let adjustment = 0;
    let payout = 0;
    for (const run of data.history) {
      const record = run as Run;
      payout += Number(record.fee || 0);
      estimated += Number(record.estimatedReward ?? record.fee ?? 0);
      actual += Number(record.actualReward ?? 0);
      adjustment += Number(record.payoutAdjustment ?? 0);
    }
    return { estimated, actual, adjustment, payout, bankFee: Number(rules.bankFeePerPeriod || 0) };
  }, [data.history, rules.bankFeePerPeriod]);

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

  // ------------------------------------------------------------ 訊息範本 CRUD
  // 一律走 patchData，只動 messageTemplates 一個欄位，不會覆蓋戰績／設定／車輛。
  const handleCreateMessageTemplate = useCallback(
    (draft: MessageTemplateDraft) => {
      patchData((prev) => ({
        messageTemplates: [
          ...(Array.isArray(prev.messageTemplates) ? prev.messageTemplates : []),
          {
            id: `msg-${Date.now()}`,
            icon: 'HelpCircle',
            title: draft.title,
            template: draft.template,
            category: draft.category,
          },
        ],
      }));
    },
    [patchData]
  );

  const handleUpdateMessageTemplate = useCallback(
    (id: string, draft: MessageTemplateDraft) => {
      patchData((prev) => ({
        messageTemplates: (prev.messageTemplates ?? []).map((item) =>
          item.id === id
            ? { ...item, title: draft.title, template: draft.template, category: draft.category }
            : item
        ),
      }));
    },
    [patchData]
  );

  const handleDeleteMessageTemplate = useCallback(
    (id: string) => {
      patchData((prev) => ({
        messageTemplates: (prev.messageTemplates ?? []).filter((item) => item.id !== id),
      }));
    },
    [patchData]
  );

  // 套用新版六則建議範本（畫面端已做兩段確認）；只覆蓋 messageTemplates 一個欄位。
  const handleResetMessageTemplates = useCallback(() => {
    patchData(() => ({
      messageTemplates: DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item })),
    }));
  }, [patchData]);

  const refreshHudPermission = useCallback(async () => {
    if (!isAndroidNative()) return;
    const { granted } = await checkOverlayPermission();
    setHudPermission(granted);
  }, []);

  const handleHudEnabledChange = useCallback(async (enabled: boolean) => {
    updateSettings({ hudEnabled: enabled });
    if (!enabled || !isAndroidNative()) return;
    setHudError(false);
    try {
      const { granted } = await requestOverlayPermission();
      setHudPermission(granted);
    } catch {
      setHudError(true);
    }
  }, [updateSettings]);

  /**
   * 引擎回呼（adoptEngineSnapshot / commitRunToHistory）的 useCallback 依賴是空陣列，
   * 直接讀 state 會拿到「第一次 render」的舊值。實機症狀：
   * 從 HUD 泡泡按「完成」結束的每一趟，戰績的工時＝0、里程＝0、變動成本＝0，淨利等於收入。
   * 用 ref 讓回呼永遠拿到最新值，又不必重建函式（重建會讓事件監聽反覆解綁）。
   */
  const latestRunRef = useRef({
    runStartTime,
    runDistanceKm,
    hasGpsFix,
    rules,
    variableCostPerKm,
    activeVehicleId: data.activeVehicleId,
    orders,
    currentLegIndex,
    appState,
    distanceResetUsed,
  });
  latestRunRef.current = {
    runStartTime,
    runDistanceKm,
    hasGpsFix,
    rules,
    variableCostPerKm,
    activeVehicleId: data.activeVehicleId,
    orders,
    currentLegIndex,
    appState,
    distanceResetUsed,
  };

  // 已套用過的引擎 revision：比它舊的快照一律丟掉（避免亂序快照把畫面拉回去）。
  const engineRevisionRef = useRef(0);

  // 最後一次寫進歷史的趟次：復原時要能撤回，否則「完成 → 復原 → 再完成」會重複計一趟（營收翻倍）。
  const lastCommittedRunRef = useRef<{
    id: string;
    startedAt: number;
  } | null>(null);

  const resetRunState = useCallback(() => {
    setOrders([]);
    setCurrentLegIndex(0);
    setBatchCount(1);
    setRunStartTime(0);
    setRunDistanceKm(0);
    setHasGpsFix(false);
    setDistanceResetUsed(false);
    setPendingUndo(null);
    setAppState('idle');
    // 取消後不要讓上一趟的金額/時間/小費留在 HUD 或算單頁（新趟不帶舊值）。
    setFeeInput('');
    setEstTimeInput('');
    setEstTimeSource('history');
    setTipInput('');
    setBonusInput('');
    autoEstimateMinutesRef.current = '';
  }, []);

  const handleBatchCountChange = useCallback((value: string) => {
    setBatchCount(clampBatchCount(Number(value || 1)));
  }, []);

  const handleClearInputs = useCallback(() => {
    setFeeInput('');
    setTipInput('');
    setBonusInput('');
    setOrderTimeInputs([]);
    setEstTimeInput('');
    setEstTimeSource('history');
    autoEstimateMinutesRef.current = '';
    setBatchCount(1);
    setMultiplierBaseFeeInput('');
    setBlacklistCheckInput('');
  }, []);

  const commitRunToHistory = useCallback(
    (
      finalOrders: Order[],
      distanceKm: number,
      options?: {
        startedAt?: number;
        endedAt?: number;
        runId?: string;
        tipAmount?: number;
        bonusFee?: number;
      }
    ) => {
      // 一律取「最新值」，不要用閉包裡的值：HUD 觸發的結算曾因此把工時／里程／成本寫成 0。
      const latest = latestRunRef.current;
      const effectiveRules = latest.rules;
      const startedAt =
        typeof options?.startedAt === 'number' && options.startedAt > 0
          ? options.startedAt
          : latest.runStartTime;
      // 平台結算：最終發放 = max(預估報酬, 實際報酬)（逐單）。
      // 依 foodpanda 2026-10-26～11-08 明細驗證：跑得比預估久會補差額，跑得短不扣。
      const payouts = finalOrders.map((order) =>
        calcOrderPayout(order.fee, Math.max(0, order.actualDuration), effectiveRules)
      );
      const estimatedRewardTotal = payouts.reduce((sum, item) => sum + item.estimatedReward, 0);
      const actualRewardTotal = payouts.reduce((sum, item) => sum + item.actualReward, 0);
      const payoutAdjustment = payouts.reduce((sum, item) => sum + item.adjustment, 0);
      const fee = payouts.reduce((sum, item) => sum + item.payout, 0);
      const endedAt =
        typeof options?.endedAt === 'number' && options.endedAt > 0
          ? options.endedAt
          : Date.now();
      const duration = startedAt > 0 ? Math.max(0, (endedAt - startedAt) / 1000) : 0;
      const estimated = finalOrders.reduce((sum, order) => sum + Math.max(0, order.estTime) * 60, 0);
      const variableCostTotal = distanceKm * latest.variableCostPerKm;
      const stableId =
        options?.runId ||
        (startedAt > 0 ? `run-${startedAt}` : `run-${endedAt}`);
      const tipVal =
        typeof options?.tipAmount === 'number' && Number.isFinite(options.tipAmount) && options.tipAmount > 0
          ? Math.round(options.tipAmount * 100) / 100
          : undefined;
      const bonusVal =
        typeof options?.bonusFee === 'number' && Number.isFinite(options.bonusFee) && options.bonusFee > 0
          ? Math.round(options.bonusFee * 100) / 100
          : undefined;
      const run: Run = {
        id: stableId,
        startedAt: startedAt > 0 ? startedAt : undefined,
        endedAt,
        time: formatRunTimeLabel(new Date(startedAt || endedAt)),
        fee,
        duration: Math.round(duration),
        estimatedDuration: Math.round(estimated),
        estKm: 0,
        distanceKm,
        distanceSource: latest.hasGpsFix ? 'gps' : 'unavailable',
        vehicleId: String(latest.activeVehicleId),
        variableCostPerKm: latest.variableCostPerKm,
        variableCostTotal,
        netProfit: fee - variableCostTotal,
        orderCount: finalOrders.length,
        cpm: duration > 0 ? fee / (duration / 60) : 0,
        // 逐單明細：夾單／疊單的每一單都各自算服務分鐘與法定下限（對帳用）。
        breakdown: buildRunBreakdown(
          finalOrders.map((order) => ({
            fee: order.fee,
            actualDuration: order.actualDuration,
            acceptedAt: order.acceptedAt,
            completedAt:
              typeof order.acceptedAt === 'number' && order.acceptedAt > 0
                ? order.acceptedAt + Math.max(0, order.actualDuration) * 1000
                : undefined,
            estTimeSource: order.estTimeSource,
          })),
          effectiveRules
        ),
        estimatedReward: Number(estimatedRewardTotal.toFixed(2)),
        actualReward: Number(actualRewardTotal.toFixed(2)),
        payoutAdjustment: Number(payoutAdjustment.toFixed(2)),
        ...(tipVal !== undefined ? { tipAmount: tipVal } : {}),
        ...(bonusVal !== undefined ? { bonusFee: bonusVal } : {}),
      };
      patchData((prev) => {
        // 跨重啟與 outbox 重送去重：同一個 run.id 絕不重複寫入。
        if (prev.history.some((existing) => existing.id === run.id)) {
          return {};
        }
        const todayKey = toTaipeiDateKey(Date.now());
        const combined = [run, ...prev.history];
        // 在 500 筆截斷之前，先把所有早於今日的日期自動歸檔進 dailySnapshots，確保舊日統計永不蒸發。
        const nextSnapshots = syncDailySnapshotsFromRuns(combined, prev.dailySnapshots, todayKey, endedAt);
        const nextHistory = combined.slice(0, 500);
        const todayStats = summarizeDay(nextHistory as Run[], todayKey);
        return {
          history: nextHistory,
          dailySnapshots: nextSnapshots,
          dayDate: todayKey,
          dayOrders: todayStats.orderCount,
          dayTotal: todayStats.grossIncome,
          deliverySeconds: prev.deliverySeconds + Math.round(duration),
        };
      });
      return run.id;
    },
    [patchData]
  );
  /**
   * React 的操作也要寫進原生狀態機。
   *
   * 為什麼：HUD 的按鈕已經直連引擎，如果主頁按鈕只改自己的 state，
   * 引擎就會停在舊狀態，下一次 HUD 顯示時會把畫面拉回去（實測就是這樣）。
   * 所以主頁的「開始配送／加單／下一站／完成」都要同步送命令。
   */
  const sendEngineCommand = useCallback(
    (action: string, payload?: Record<string, unknown>) => {
      if (!isAndroidNative()) return;
      void runEngineCommand({
        action,
        commandId: `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        payload: JSON.stringify(payload ?? {}),
      })
        .then((res) => {
          const snap = (res as { snapshot?: { revision?: number } } | null | undefined)?.snapshot;
          const rev = Number(snap?.revision) || 0;
          if (rev > engineRevisionRef.current) {
            engineRevisionRef.current = rev;
            setEngineRevision(rev);
          }
        })
        .catch(() => {});
    },
    [],
  );

  /**
   * 把「整份訂單狀態」一次推給原生引擎（sync_state）。
   *
   * 為什麼需要它：前端有一堆操作沒有對應的原生 action ——
   * 佇列先標「已送達」、復原、刪單、重排、改金額、加單。
   * 舊版這些操作只改 React state，引擎還記著舊的一份，
   * 於是下一次引擎快照（HUD 任何一顆按鈕）就把畫面拉回去 —— 這就是「HUD 與主頁不同步」。
   * 改成「前端改完就整份覆蓋引擎」，兩邊永遠一致；而且 id 沿用前端的，
   * 不會像 add_order 那樣由原生產生新 UUID 導致同一單出現兩筆。
   */
  const syncEngineOrders = useCallback(
    (
      nextOrders: Order[],
      nextLeg: number,
      nextAppState: 'running' | 'idle' = 'running',
      runStartedAtOverride?: number
    ) => {
      const payload = buildSyncStatePayload(
        nextOrders,
        nextLeg,
        nextAppState,
        typeof runStartedAtOverride === 'number' && runStartedAtOverride > 0
          ? runStartedAtOverride
          : latestRunRef.current.runStartTime
      );
      sendEngineCommand('sync_state', payload);
    },
    [sendEngineCommand]
  );

  const startDeliveryWith = useCallback(
    (params: { fee: string; count: number; minutes: number; acceptOffsetSeconds?: number; fees?: number[]; estTimeSource?: EstimateSource }) => {
      // 開始新趟前，先取消上一趟結束時排的「900ms 後回待機」。
      if (resetRunTimerRef.current !== null) {
        window.clearTimeout(resetRunTimerRef.current);
        resetRunTimerRef.current = null;
      }
      const providedFees = Array.isArray(params.fees) && params.fees.length > 0
        ? params.fees.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0)
        : [];
      const totalFee = providedFees.length > 0
        ? providedFees.reduce((sum, value) => sum + value, 0)
        : Number(params.fee || 0);
      // 歷史 bug：「按了開始配送卻沒反應」。原因是時間欄位可能為空/未同步，
      // 舊版直接 return。這裡改成有金額就一定要動，缺時間時用 20 分鐘的保守預設，
      // 讓使用者至少進得去跑單中，之後可在跑單頁調整。
      const minutes = Number(params.minutes || 0) > 0 ? Number(params.minutes) : 20;
      if (!Number.isFinite(totalFee) || totalFee <= 0) return;
      const count = clampBatchCount(params.count);
      const fees = providedFees.length === count
        ? providedFees.map((value) => Math.round(value * 100) / 100)
        : splitFeeAcrossOrders(totalFee, count);
      /**
       * 疊單時平台只給「一個」整體 ETA，兩單的服務時間是重疊的，不是接力。
       * 原本 minutes / count（20 分 / 2 單 = 每單 10 分）會讓每單都撞 45 元地板，
       * 預估下限被嚴重低估：110 元的 2 疊單看似達標（下限 90），實際下限是 163 元。
       * 因此每一單都用整趟 ETA 預估。
       */
      const perOrderMinutes = minutes;
      /**
       * 專法的服務期間從「接單」起算（前往店家＋候餐＋配送都在內）。
       * 使用者可能是接單後才打開本 App，所以允許回填已過的分鐘數，
       * 否則 acceptedAt 會偏晚、服務分鐘被低估、法定下限也會算少。
       */
      // 預設 30 秒（使用者通常 30 秒內填完），不需要另外選。
      const acceptOffsetSeconds = Number.isFinite(params.acceptOffsetSeconds)
        ? Math.max(0, Number(params.acceptOffsetSeconds))
        : 0;
      const acceptedAt = Date.now() - acceptOffsetSeconds * 1000;
      const started: Order[] = fees.map((fee, index) =>
        createOrder({
          fee,
          estTime: perOrderMinutes,
          status: index === 0 ? 'active' : 'pending',
          startTime: acceptedAt,
          acceptedAt,
          // 只給總額時逐單金額是分攤出來的，畫面要標「分攤估計」。
          feeSplit: providedFees.length !== count,
          // 這一趟的預估分鐘是自動帶入還是使用者填的，開單當下就定案，之後寫進戰績。
          estTimeSource: normalizeEstimateSource(params.estTimeSource ?? estTimeSource),
        })
      );
      setOrders(started);
      setCurrentLegIndex(0);
      setRunStartTime(acceptedAt);
      setRunDistanceKm(0);
      setHasGpsFix(false);
      setDistanceResetUsed(false);
      setPendingUndo(null);
      setAppState('running');
      setTab('calculator');
      // 同步寫進原生狀態機（HUD 與主頁共用同一份真相）。
      // 這裡刻意用 sync_state 而不是 start_delivery：start_delivery 會由原生自己產生 UUID，
      // 前端與引擎就是兩組不同 id，之後任何快照合併都會對不上（feeSplit 等前端欄位也會掉）。
      syncEngineOrders(started, 0, 'running', acceptedAt);
      patchData((prev) => ({
        onlineSeconds: prev.onlineSeconds,
        acceptedOfferCount: prev.acceptedOfferCount + 1,
        appearedOfferCount: prev.appearedOfferCount + 1,
      }));
    },
    // acceptOffsetSeconds 改為固定 0（平台演算法決定分鐘，設定回推無意義）。
    // estTimeSource 同理：漏了它，這裡讀到的永遠是初始值 'history'，
    // 使用者明明手打成 35 分，開出來的單卻被記成「歷史推估」——來源標記整條就失真了。
    [patchData, syncEngineOrders, estTimeSource]
  );

  const handleStartDelivery = useCallback(() => {
    startDeliveryWith({
      fee: String(feeValue),
      count: batchCount,
      minutes: Number(estTimeInput || 0),
      // 明確帶進來，不要靠閉包裡的狀態猜。
      estTimeSource,
    });
  }, [batchCount, estTimeInput, estTimeSource, feeValue, startDeliveryWith]);

  const finishRun = useCallback(
    (
      finalOrders: Order[],
      distanceKm: number,
      options?: { startedAt?: number; endedAt?: number; runId?: string; ackRunKey?: string }
    ) => {
      /*
       * 冪等：HUD 的「完成」在背景可能被按兩次（或 JS 收到兩筆 complete），
       * 以「這趟的開始時間」當鍵，只結算一次。
       */
      const anchorStartedAt =
        typeof options?.startedAt === 'number' && options.startedAt > 0
          ? options.startedAt
          : latestRunRef.current.runStartTime > 0
            ? latestRunRef.current.runStartTime
            : finalOrders[0]?.acceptedAt ?? 0;
      const key = anchorStartedAt;
      if (key > 0 && finishedRunKeyRef.current === key) {
        setAppState('summary');
        return;
      }
      finishedRunKeyRef.current = key;
      if (options?.ackRunKey && !pendingAckRunKeysRef.current.includes(options.ackRunKey)) {
        pendingAckRunKeysRef.current.push(options.ackRunKey);
      }
      /*
       * 順序很重要：先把「收尾」排進 pendingFinalizeRef，再寫入。
       * persist effect 只有在 localStorage 真的寫成功時才會呼叫它（含 HUD 觸發的完成！），
       * 所以「畫面清空與引擎歸零」一定晚於「資料落地」；寫失敗就什麼都不清，資料留在畫面上。
       */
      setSaveStatus('saving');
      pendingFinalizeRef.current = () => {
        const current = latestRunRef.current;
        if (current.appState === 'running' && current.runStartTime !== anchorStartedAt) return;
        setAppState('summary');
        resetRunStateKeepSummary(anchorStartedAt);
      };
      const runId = commitRunToHistory(finalOrders, distanceKm, {
        startedAt: anchorStartedAt,
        endedAt: options?.endedAt,
        runId: options?.runId,
        tipAmount: Number(tipInput || 0) || undefined,
        bonusFee: Number(bonusInput || 0) || undefined,
      });
      lastCommittedRunRef.current = { id: runId, startedAt: anchorStartedAt };
      /*
       * 保險：若資料內容剛好沒變（例如重複 id 已被寫入），persist effect 不會重跑，
       * 狀態就會卡在 saving。1.5 秒後自己補寫一次，仍然失敗才報錯。
       */
      if (saveRetryTimerRef.current !== null) window.clearTimeout(saveRetryTimerRef.current);
      saveRetryTimerRef.current = window.setTimeout(() => {
        saveRetryTimerRef.current = null;
        const finalize = pendingFinalizeRef.current;
        if (!finalize) return;
        if (writeJson(DATA_KEY, dataRef.current)) {
          if (pendingAckRunKeysRef.current.length > 0) {
            const keysToAck = pendingAckRunKeysRef.current.splice(0);
            for (const runKey of keysToAck) {
              void ackPendingRun(runKey);
            }
          }
          pendingFinalizeRef.current = null;
          setSaveStatus('idle');
          finalize();
        } else {
          setSaveStatus('error');
        }
      }, 1500);
    },
    [bonusInput, commitRunToHistory, tipInput]
  );

  function resetRunStateKeepSummary(startedAt: number) {
    // Keep summary visible for one render cycle, then fall back to idle on the next tick.
    // #5：這個計時器要能被「立刻開始下一趟」取消，否則新趟會被它清掉（按了開始配送卻變回待命）。
    if (resetRunTimerRef.current !== null) {
      window.clearTimeout(resetRunTimerRef.current);
    }
    // 前端收工時也把原生狀態機重置，免得下次啟動原生舊資料又覆蓋前端。
    if (startedAt > 0) void resetEngineState(startedAt);
    resetRunTimerRef.current = window.setTimeout(() => {
      resetRunTimerRef.current = null;
      // WO-RESET-GUARD (2026-12-21): 這 900ms 內若引擎已開始新趟（例如 React 在背景
      // 凍結期間從 HUD 直接開跑，返回前景時快照先套用、計時器才醒），不可清掉新狀態，
      // 交給回前景套用的快照接手；否則主頁會被重置成待機、計時歸零（引擎其實仍在跑）。
      if (latestRunRef.current.appState === 'running') return;
      setOrders([]);
      setCurrentLegIndex(0);
      setBatchCount(1);
      setRunStartTime(0);
      setRunDistanceKm(0);
      setHasGpsFix(false);
      setDistanceResetUsed(false);
      setAppState('idle');
      // 這趟結束後清掉輸入與小費／獎金，避免下一趟的 HUD 待機畫面帶著上一趟的金額。
      setFeeInput('');
      setEstTimeInput('');
      setEstTimeSource('history');
      setTipInput('');
      setBonusInput('');
      autoEstimateMinutesRef.current = '';
    }, 900);
  }

  const completeCurrentLeg = useCallback(() => {
    // 已經不在跑單中（例如剛完成、summary）就不要再結算一次。
    if (appState !== 'running') return;
    if (!activeOrder) return;
    const completedAt = Date.now();
    /*
     * 站點推進的規則（含「不可把已完成的後單復活」、「後面沒有未完成單就收工」）
     * 都在 leg-progress.advanceLeg 裡，由測試釘住；這裡只負責套用結果。
     */
    const { orders: nextOrders, nextLeg } = advanceLeg(orders, currentLegIndex, completedAt, runStartTime);
    if (nextLeg === -1) {
      // 後面沒有未完成的單 → 這一趟結束（不管它在陣列的第幾個位置）。
      finishRun(nextOrders, runDistanceKm);
      return;
    }
    setOrders(nextOrders);
    setCurrentLegIndex(nextLeg);
    // 主頁按鈕也要寫進引擎，否則下一次引擎快照會把站點拉回舊的。
    syncEngineOrders(nextOrders, nextLeg);
  }, [
    activeOrder,
    appState,
    currentLegIndex,
    finishRun,
    orders,
    runDistanceKm,
    runStartTime,
    syncEngineOrders,
  ]);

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
      runStartTimeBefore: runStartTime,
      hasGpsFixBefore: hasGpsFix,
      distanceResetUsedBefore: distanceResetUsed,
    });
    completeCurrentLeg();
  }, [activeOrder, appState, completeCurrentLeg, currentLegIndex, distanceResetUsed, hasGpsFix, orders, runDistanceKm, runStartTime]);

  const handleLegCompleteWithUndo = useCallback(() => {
    handleLegComplete();
  }, [handleLegComplete]);

  const handleUndo = useCallback(() => {
    const restore = buildUndoRestore(pendingUndo);
    if (!restore || !pendingUndo || pendingUndo.expiresAt <= Date.now()) {
      setPendingUndo(null);
      return;
    }
    /*
     * 復原要處理三件事，缺一件使用者就會覺得「按了沒用」：
     * 1. 完成最後一單時 finishRun 已把這一趟寫進歷史，而且排了「900ms 後回待機」。
     *    不撤掉 → 8 秒的復原列其實只有 0.9 秒壽命，撤了歷史卻被計時器打回 idle；
     *    不撤歷史 → 復原後再完成一次，戰績會多一趟、營收翻倍。
     * 2. React state 要還原。
     * 3. 要同步給原生引擎：舊版只還原 React，下一次引擎快照就把復原結果蓋回去。
     */
    if (resetRunTimerRef.current !== null) {
      window.clearTimeout(resetRunTimerRef.current);
      resetRunTimerRef.current = null;
    }
    const committed = lastCommittedRunRef.current;
    if (pendingUndo.type === 'complete' && committed && committed.startedAt === restore.runStartTime) {
      lastCommittedRunRef.current = null;
      finishedRunKeyRef.current = null;
      pendingFinalizeRef.current = null;
      if (saveRetryTimerRef.current !== null) {
        window.clearTimeout(saveRetryTimerRef.current);
        saveRetryTimerRef.current = null;
      }
      patchData((prev) => {
        const removed = prev.history.find((run) => run.id === committed.id);
        if (!removed) return {};
        const history = prev.history.filter((run) => run.id !== committed.id);
        const todayKey = toTaipeiDateKey(Date.now());
        const today = summarizeDay(history as Run[], todayKey);
        return {
          history,
          dayDate: todayKey,
          dayOrders: today.orderCount,
          dayTotal: today.grossIncome,
          deliverySeconds: Math.max(0, prev.deliverySeconds - Math.round(Number(removed.duration) || 0)),
        };
      });
    }
    setOrders(restore.orders);
    setCurrentLegIndex(restore.currentLegIndex);
    setAppState(restore.appState);
    // 工時基準一定要一起還原，否則「取消 → 復原」後計時從 0 開始（舊版就是這樣假修好）。
    if (typeof restore.runStartTime === 'number') setRunStartTime(restore.runStartTime);
    if (typeof restore.distanceKm === 'number') setRunDistanceKm(restore.distanceKm);
    if (typeof restore.hasGpsFix === 'boolean') setHasGpsFix(restore.hasGpsFix);
    if (typeof restore.distanceResetUsed === 'boolean') setDistanceResetUsed(restore.distanceResetUsed);
    setPendingUndo(null);
    // 復原後的整份狀態推回引擎（用還原後的 runStartTime，不要用還沒 re-render 的舊值）。
    syncEngineOrders(
      restore.orders,
      restore.currentLegIndex,
      restore.appState === 'running' ? 'running' : 'idle',
      typeof restore.runStartTime === 'number' ? restore.runStartTime : undefined
    );
  }, [patchData, pendingUndo, syncEngineOrders]);

  const handleCancelRun = useCallback(() => {
    /**
     * 取消＝單擊即生效（2026-11-15 使用者選定：單擊取消＋8 秒復原）。
     *
     * 兩層歷史 bug：
     * 1. `resetRunState()` 內部會 `setPendingUndo(null)`，所以必須先重置、再寫入快照。
     * 2. 只寫快照還不夠：快照沒記 `runStartTime`，復原後工時會從 0 重算；
     *    而且復原列原本掛在 RunningPanel（僅 appState === 'running' 時渲染），
     *    取消後 appState 變 'idle' → 復原列根本不會出現。現在改由頁面層的 UndoBar 渲染。
     */
    const snapshot = {
      type: 'cancel' as const,
      expiresAt: Date.now() + 8000,
      createdAt: Date.now(),
      order: null,
      orderIndex: null,
      ordersSnapshot: orders.map((order) => ({ ...order })),
      currentLegIndexBefore: currentLegIndex,
      appStateBefore: appState,
      distanceKmBefore: runDistanceKm,
      runStartTimeBefore: runStartTime,
      hasGpsFixBefore: hasGpsFix,
      distanceResetUsedBefore: distanceResetUsed,
    };
    /*
     * 取消＝這一趟不存在：原生引擎也要歸零。
     * 否則 HUD 每次顯示都會採用引擎的舊快照（running），
     * 使用者回桌面就看到「完成配送」，得再按一次才回到待命（實機回報）。
     */
    void resetEngineState(runStartTime > 0 ? runStartTime : undefined);
    resetRunState();
    setPendingUndo(snapshot);
  }, [appState, currentLegIndex, distanceResetUsed, hasGpsFix, orders, resetRunState, runDistanceKm, runStartTime]);

  /**
   * 金額一輸入就自動帶出「預估時間」（只在時間還沒填時）。
   * 依據：45 元＝11 分起，其後金額 ÷ 4.0833 向上取整（寧可高估時間，避免元/分被高估）。
   */
  const handleFeeInputChange = useCallback<React.Dispatch<React.SetStateAction<string>>>(
    (next) => {
      setFeeInput((prev) => {
        const value = typeof next === 'function' ? next(prev) : next;
        const fee = parseFeeInput(value);
        const estimated = estimateMinutesFromFee(fee, rules);
        /*
         * 金額一改就自動帶出預估時間。
         * 注意：使用者是一個字一個字打（1 → 11 → 110），若只判斷「有沒有值」，
         * 第一碼就會把 11 分鎖住（實測 110 元被算成 11 分）。
         * 所以改成「只要目前值還是上一次自動算出來的，就繼續跟著更新」；
         * 一旦使用者手動改過，就不再覆蓋。
         */
        setEstTimeInput((prevMinutes) => {
          if (!shouldRefreshFeeEstimate(prevMinutes, estTimeSource, autoEstimateMinutesRef.current, estimated)) {
            return prevMinutes;
          }
          const next = String(estimated);
          autoEstimateMinutesRef.current = next;
          setEstTimeSource('history');
          return next;
        });
        return value;
      });
    },
    [rules, estTimeSource],
  );
  /**
   * 採用原生 DeliveryEngine 的快照（引擎是唯一真相）。
   *
   * 只在「原生說有跑單」時採用：
   * 若原生是 idle 但前端還記得一趟（例如升級前的舊 localStorage），不能反過來把使用者正在跑的單清掉。
   *
   * 這個回呼的依賴刻意是空陣列（事件監聽只綁一次），所以內部一律讀 latestRunRef，
   * 不能直接讀 state —— 舊版就是讀閉包值，導致 HUD 結束的每一趟戰績工時／里程／成本都是 0。
   */
  const adoptEngineSnapshot = useCallback((raw: unknown) => {
    let snap: {
      revision: number;
      appState: 'idle' | 'running' | 'summary';
      currentLeg: number;
      runStartedAt: number;
      endedAt?: number;
      runKey?: string;
      orders: Array<{
        id: string;
        fee: number;
        estMinutes: number;
        acceptedAt: number;
        status: 'pending' | 'active' | 'completed';
        actualSeconds: number;
        estTimeSource?: string;
      }>;
    } | null = null;
    try {
      snap = typeof raw === 'string' ? JSON.parse(raw) : (raw as typeof snap);
    } catch {
      return;
    }
    if (!snap || !Array.isArray(snap.orders)) return;
    if (snap.appState === 'idle' && snap.orders.length === 0) {
      const idleRev = Number(snap.revision) || 0;
      if (idleRev > engineRevisionRef.current) {
        engineRevisionRef.current = idleRev;
        setEngineRevision(idleRev);
      }
      return;
    }

    /*
     * 丟掉「比已套用過的還舊」的快照。
     * 引擎每次命令都會 revision+1，但廣播與 JS 自己送出的 sync_state 回應可能亂序抵達；
     * 舊版沒有這層保護，所以會出現「畫面明明已經更新，又被一筆舊快照拉回去」。
     */
    const revision = Number(snap.revision) || 0;
    if (revision > 0 && revision < engineRevisionRef.current) return;
    if (revision > 0) {
      engineRevisionRef.current = revision;
      setEngineRevision(revision);
    }

    /*
     * P0：HUD 按「送達」走原生引擎並廣播 summary 快照。
     * 統一收斂進 finishRun（saveStatus 狀態機）：必須等 localStorage 確認寫入成功後，
     * 才通知原生 ackPendingRun + resetEngineState 並清空畫面，杜絕寫入失敗時遺失戰績。
     */
    if (snap.appState === 'summary') {
      const finishedKey = snap.runStartedAt > 0 ? snap.runStartedAt : snap.orders[0]?.acceptedAt ?? 0;
      const runKey = snap.runKey || (finishedKey > 0 ? `run-${finishedKey}` : '');
      if (finishedKey > 0 && finishedRunKeyRef.current !== finishedKey) {
        const previousByIdForSummary = new Map(latestRunRef.current.orders.map((order) => [order.id, order]));
        const engineOrders: Order[] = snap.orders.map((order) => {
          const previous = previousByIdForSummary.get(order.id);
          const resolvedSource = normalizeEstimateSource(order.estTimeSource ?? previous?.estTimeSource);
          return {
            id: order.id,
            fee: order.fee,
            estTime: order.estMinutes,
            status: order.status,
            startTime: order.acceptedAt,
            acceptedAt: order.acceptedAt,
            actualDuration: order.actualSeconds,
            ...(previous?.feeSplit ? { feeSplit: previous.feeSplit } : {}),
            estTimeSource: resolvedSource,
          };
        });
        void reportEvent('adoptSummary', `key=${finishedKey} orders=${engineOrders.length}`);
        const beforeOrders = latestRunRef.current.orders;
        const beforeLeg = latestRunRef.current.currentLegIndex;
        const anchorOrder = beforeOrders[beforeLeg] ?? beforeOrders[beforeOrders.length - 1];
        if (beforeOrders.length > 0 && anchorOrder) {
          setPendingUndo({
            type: 'complete',
            expiresAt: Date.now() + 8000,
            createdAt: Date.now(),
            order: { ...anchorOrder },
            orderIndex: beforeLeg,
            ordersSnapshot: beforeOrders.map((order) => ({ ...order })),
            currentLegIndexBefore: beforeLeg,
            appStateBefore: 'running',
            distanceKmBefore: latestRunRef.current.runDistanceKm,
            runStartTimeBefore: finishedKey,
            hasGpsFixBefore: latestRunRef.current.hasGpsFix,
            distanceResetUsedBefore: latestRunRef.current.distanceResetUsed,
          });
        }
        finishRun(engineOrders, latestRunRef.current.runDistanceKm, {
          startedAt: snap.runStartedAt,
          endedAt: snap.endedAt,
          runId: runKey || undefined,
          ackRunKey: runKey || undefined,
        });
        void reportEvent('historyCommitted', `key=${finishedKey} fee=${engineOrders.reduce((sum, order) => sum + order.fee, 0)}`);
        return;
      }
      // 已經結算過的 summary：只有在非 saving/error 狀態才可再次送出 resetEngineState。
      if (finishedRunKeyRef.current === finishedKey && revision >= engineRevisionRef.current && !pendingFinalizeRef.current) {
        if (runKey && lastSavedDataRef.current?.history.some((run) => run.id === runKey)) {
          void ackPendingRun(runKey);
        }
        if (finishedKey > 0) void resetEngineState(finishedKey);
      }
      return;
    }

    const previousById = new Map(latestRunRef.current.orders.map((order) => [order.id, order]));
    const adopted: Order[] = snap.orders.map((order) => {
      const previous = previousById.get(order.id);
      const resolvedSource = normalizeEstimateSource(order.estTimeSource ?? previous?.estTimeSource);
      return {
        id: order.id,
        fee: order.fee,
        estTime: order.estMinutes,
        status: order.status,
        startTime: order.acceptedAt,
        acceptedAt: order.acceptedAt,
        actualDuration: order.actualSeconds,
        ...(previous?.feeSplit ? { feeSplit: previous.feeSplit } : {}),
        estTimeSource: resolvedSource,
      };
    });
    setOrders(adopted);
    const snapshotLeg = Math.max(0, Math.min(snap.currentLeg, adopted.length - 1));
    const activeLeg = normalizeLegIndex(adopted, snapshotLeg);
    setCurrentLegIndex(activeLeg);
    const activeOrder = adopted[activeLeg];
    if (activeOrder) {
      setFeeInput(activeOrder.fee.toFixed(2));
      setEstTimeInput(String(Math.max(1, activeOrder.estTime)));
      setEstTimeSource(normalizeEstimateSource(activeOrder.estTimeSource));
      setBatchCount(clampBatchCount(adopted.length));
    }
    if (snap.runStartedAt > 0) setRunStartTime(snap.runStartedAt);
    setAppState(snap.appState === 'running' ? 'running' : 'idle');
  }, [finishRun]);

  /**
   * 排空原生 SQLite completed_runs_outbox：
   * 若背景 WebView 凍結期間使用者在 HUD 連續完成第 1 趟並開跑第 2 趟，
   * 第 1 趟仍安全躺在 outbox 中，這裡於啟動與回前景時逐筆補寫至 localStorage 並 ack。
   */
  const drainPendingEngineRuns = useCallback(async () => {
    if (!isAndroidNative()) return;
    const pendingList = await listPendingRuns();
    if (!pendingList.length) return;
    const savedIds = new Set((lastSavedDataRef.current?.history ?? []).map((run) => run.id));
    for (const item of pendingList) {
      const runKey = String(item?.runKey || '');
      if (!runKey) continue;
      if (savedIds.has(runKey)) {
        void ackPendingRun(runKey);
        continue;
      }
      if (pendingAckRunKeysRef.current.includes(runKey)) continue;
      const payload = (typeof item.payload === 'string'
        ? (() => {
            try {
              return JSON.parse(item.payload);
            } catch {
              return null;
            }
          })()
        : item.payload) as {
        runStartedAt?: number;
        endedAt?: number;
        orders?: Array<{
          id: string;
          fee: number;
          estMinutes: number;
          acceptedAt: number;
          status: 'pending' | 'active' | 'completed';
          actualSeconds: number;
          estTimeSource?: string;
        }>;
      } | null;
      if (!payload || !Array.isArray(payload.orders) || payload.orders.length === 0 ||
          payload.orders.some((order) => !order || typeof order.id !== 'string' || order.id.length === 0)) {
        continue;
      }
      const outboxOrders: Order[] = payload.orders.map((order) => ({
        id: order.id,
        fee: Number(order.fee) || 0,
        estTime: Math.max(1, Number(order.estMinutes) || 20),
        status: 'completed',
        startTime: Number(order.acceptedAt) || 0,
        acceptedAt: Number(order.acceptedAt) || 0,
        actualDuration: Math.max(0, Number(order.actualSeconds) || 0),
        estTimeSource: normalizeEstimateSource(order.estTimeSource),
      }));
      pendingAckRunKeysRef.current.push(runKey);
      setSaveStatus('saving');
      commitRunToHistory(outboxOrders, 0, {
        startedAt: Number(payload.runStartedAt) || outboxOrders[0]?.acceptedAt || 0,
        endedAt: Number(payload.endedAt) || Number(item.createdAt) || Date.now(),
        runId: runKey,
      });
      void reportEvent('outboxCommitted', `key=${runKey} orders=${outboxOrders.length}`);
    }
  }, [commitRunToHistory]);
  /** 主頁夾單面板的即時建議已移到 AddOnAdviceCard（自己訂閱 useNow，跟頁面解耦）。 */
  const handleAddOnConfirm = useCallback(
    (feeText: string, count: number, providedFees?: number[] | null, hudMinutes?: number, minutesManual?: boolean) => {
      const fee = parseFeeInput(feeText);
      if (!Number.isFinite(fee) || fee <= 0) {
        setActiveModal(null);
        setAddOnMinutesManual(false);
        return;
      }
      const safeCount = clampBatchCount(count);
      const fromHud = providedFees && providedFees.length === safeCount
        ? providedFees.map((value) => Math.round(value * 100) / 100)
        : null;
      const provided = fromHud ?? (addOnFees && addOnFees.length === safeCount
        ? addOnFees.map((value) => Math.round(value * 100) / 100)
        : null);
      const fees = provided ?? splitFeeAcrossOrders(fee, safeCount);
      setAddOnFees(null);
      const acceptedAt = Date.now();
      // 加單時若明確手動修改分鐘（或 HUD 帶入分鐘），標成 manual；否則依目前自動來源。
      const addMinutes = (Number(hudMinutes) || 0) > 0 ? Number(hudMinutes) : (Number(estTimeInput || 0) || 20);
      const addSource: EstimateSource =
        minutesManual === true
          ? 'manual'
          : minutesManual === false
            ? 'history'
            : (Number(hudMinutes) || 0) > 0
              ? 'manual'
              : normalizeEstimateSource(estTimeSource);
      const added: Order[] = fees.map((item) =>
        createOrder({
          fee: item,
          estTime: Math.max(1, addMinutes),
          status: 'pending',
          acceptedAt,
          feeSplit: !provided,
          estTimeSource: addSource,
        })
      );
      const nextOrders = [...orders, ...added];
      setOrders(nextOrders);
      syncEngineOrders(nextOrders, currentLegIndex);
      setActiveModal(null);
      setAddOnMinutesManual(false);
    },
    [addOnFees, currentLegIndex, estTimeInput, estTimeSource, orders, syncEngineOrders]
  );

  const handleDeliverOrder = useCallback(
    (index: number) => {
      const order = orders[index];
      if (!order) return;
      // 目前站點就是正在跑的那一單 → 走跟「下一單」完全同一條路徑
      // （含 undo 快照、把 station 標記完成、推進 currentLegIndex、最後一單結算）。
      // 舊版只把 status 改成 completed、currentLegIndex 不動，
      // 所以畫面仍停在原站、按了看起來像「沒作用」。
      if (index === currentLegIndex) {
        handleLegCompleteWithUndo();
        return;
      }
      if (order.status === 'completed') return;
      /*
       * 「先送後面那一單」——夾單時很常見（第二單先到）。
       *
       * 舊版只把 status 改成 completed，沒寫 undo、沒通知引擎、也沒檢查是否全部完成，
       * 導致三個症狀同時發生：
       * 1. 引擎還記著這單沒送 → HUD 下一次動作的快照把它復活成 pending/active。
       * 2. 使用者不能反悔（沒有 8 秒復原）。
       * 3. 若這是最後一筆未完成的單，這一趟永遠不會結算。
       */
      const completedAt = Date.now();
      const nextOrders = markOrderCompleted(orders, index, completedAt, runStartTime);
      setPendingUndo({
        type: 'complete',
        expiresAt: Date.now() + 8000,
        createdAt: Date.now(),
        order: { ...order },
        orderIndex: index,
        ordersSnapshot: orders.map((item) => ({ ...item })),
        currentLegIndexBefore: currentLegIndex,
        appStateBefore: appState,
        distanceKmBefore: runDistanceKm,
        runStartTimeBefore: runStartTime,
        hasGpsFixBefore: hasGpsFix,
        distanceResetUsedBefore: distanceResetUsed,
      });
      // 全部完成才算收工；否則只更新這一筆，站點不動。
      if (nextOrders.every((item) => item.status === 'completed')) {
        finishRun(nextOrders, runDistanceKm);
        return;
      }
      setOrders(nextOrders);
      syncEngineOrders(nextOrders, currentLegIndex);
    },
    [
      appState,
      currentLegIndex,
      distanceResetUsed,
      finishRun,
      handleLegCompleteWithUndo,
      hasGpsFix,
      orders,
      runDistanceKm,
      runStartTime,
      syncEngineOrders,
    ]
  );

  const handleSelectOrder = useCallback(
    (index: number) => {
      if (appState !== 'running') return;
      const target = orders[index];
      if (!target || target.status === 'completed') return;
      const { orders: nextOrders, legIndex } = selectOrderLeg(orders, index);
      setOrders(nextOrders);
      setCurrentLegIndex(legIndex);
      syncEngineOrders(nextOrders, legIndex);
    },
    [appState, orders, syncEngineOrders]
  );

  const handleEditOrder = useCallback((index: number) => {
    const order = orders[index];
    if (!order) return;
    setEditingOrderIndex(index);
    setFeeInput(String(order.fee));
    setEstTimeInput(String(Math.round(order.estTime)));
    // 編輯既有訂單時，來源要沿用「那一單」原本的來源，不能借用目前編輯器的狀態。
    setEstTimeSource(normalizeEstimateSource(order.estTimeSource));
    setActiveModal('editOrder');
  }, [orders]);

  const handleDeleteOrder = useCallback(
    (index: number) => {
      const next = orders.filter((_, i) => i !== index);
      if (next.length === 0) {
        // 刪光了就等於沒在跑單：引擎也要一起歸零，否則 HUD 還掛著一張已不存在的單。
        setOrders([]);
        setCurrentLegIndex(0);
        syncEngineOrders([], 0, 'idle');
        return;
      }
      /*
       * 刪掉的若是「目前這一單」，index 之後的單會往前補，所以站點要跟著往前移一格；
       * 補位後那張單還是 pending，要順手升成 active，否則畫面上「當前單」是待送狀態
       * （舊版沒有這一步，刪完會出現「第 1 單」但卡片顯示待送）。
       */
      const adjusted = currentLegIndex > index ? currentLegIndex - 1 : currentLegIndex;
      const leg = Math.min(Math.max(0, adjusted), next.length - 1);
      const normalized = next.map((order, i) =>
        i === leg && order.status === 'pending' ? { ...order, status: 'active' as const } : order
      );
      setOrders(normalized);
      setCurrentLegIndex(leg);
      // 舊版完全沒通知引擎 → 下一次快照會把刪掉的單加回來，站點也退回舊索引。
      syncEngineOrders(normalized, leg, appState === 'running' ? 'running' : 'idle');
    },
    [appState, currentLegIndex, orders, syncEngineOrders]
  );

  const handleReorderOrder = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= orders.length || toIndex >= orders.length) return;
    /*
     * 重排時站點要用「單的身分」跟著跑，不能用舊索引。
     * 舊版把 active 單從第 0 拖到第 1 之後，currentLegIndex 還是 0，
     * 於是「當前單」在無提示下換人，按完成會結算到錯的訂單。
     */
    const activeId = orders[currentLegIndex]?.id;
    const next = [...orders];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    const movedLeg = activeId ? next.findIndex((order) => order.id === activeId) : -1;
    const leg = movedLeg >= 0 ? movedLeg : Math.min(currentLegIndex, next.length - 1);
    setOrders(next);
    setCurrentLegIndex(Math.max(0, leg));
    syncEngineOrders(next, Math.max(0, leg));
  }, [currentLegIndex, orders, syncEngineOrders]);

  const handleNewShift = useCallback(() => {
    const nowMs = Date.now();
    const todayKey = toTaipeiDateKey(nowMs);
    patchData((prev) => ({
      dayDate: todayKey,
      dailySnapshots: syncDailySnapshotsFromRuns(prev.history, prev.dailySnapshots, todayKey, nowMs, 'shift_reset_auto'),
      dayOrders: 0,
      dayTotal: 0,
      onlineSeconds: 0,
      idleSeconds: 0,
      deliverySeconds: 0,
      acceptedOfferCount: 0,
      appearedOfferCount: 0,
    }));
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

  /**
   * 編輯單筆戰績。
   *
   * ⚠️ 舊版 bug：`handleEditRun` 的實作是 `history.filter(run => run.id !== runId)`，
   * 也就是「按編輯＝刪除」，而且沒有確認。現在改成真正的就地更新（收入／工時／平台實付）。
   */
  const handleUpdateRun = useCallback(
    (runId: string, patch: { fee?: number; durationSeconds?: number; platformPaid?: number }) => {
      patchData((prev) => ({
        ...prev,
        history: prev.history.map((run) =>
          run.id === runId ? applyRunEdit(run as Run, patch) : run
        ),
      }));
    },
    [patchData]
  );

  /**
   * 修正單筆金額（戰績 → 展開一趟 → 修正金額）。
   * 會連動重算：該單 cpm／法定下限／補足，以及整趟收入、實拿、補差、cpm、淨利。
   */
  const handleUpdateOrderFee = useCallback(
    (runId: string, orderIndex: number, fee: number) => {
      patchData((prev) => ({
        ...prev,
        history: prev.history.map((run) =>
          run.id === runId ? updateBreakdownOrderFee(run as Run, orderIndex, fee, rules) : run
        ),
      }));
    },
    [patchData, rules],
  );
  /** 一次修正多筆單（戰績的「修正各單金額」面板）。 */
  const handleUpdateOrdersFee = useCallback(
    (runId: string, feesByIndex: Record<number, number>) => {
      patchData((prev) => ({
        ...prev,
        history: prev.history.map((run) =>
          run.id === runId ? updateBreakdownOrderFees(run as Run, feesByIndex, rules) : run
        ),
      }));
    },
    [patchData, rules],
  );
  const handleDeleteRun = useCallback((runId: string) => {
    patchData((prev) => ({ history: prev.history.filter((run) => run.id !== runId) }));
  }, [patchData]);

  const handleExportBackupJson = useCallback(async () => {
    const todayKey = toTaipeiDateKey(Date.now());
    const content = buildBackupJson(APP_VERSION, {
      vehicles: data.vehicles,
      activeVehicleId: data.activeVehicleId,
      history: data.history,
      dailySnapshots: data.dailySnapshots,
      monthlyMaintenanceCosts: data.monthlyMaintenanceCosts,
      settings: data.settings,
      messageTemplates: data.messageTemplates,
    });
    const fileName = buildBackupFileName(todayKey);
    const result = await CsvExport.exportCsv({ filename: fileName, content });
    if (!result.success && typeof window !== 'undefined') {
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    }
  }, [data]);

  const handleImportBackupJson = useCallback(
    (rawText: string): { ok: boolean; message: string } => {
      const parsed = parseBackupJson(rawText);
      if (!parsed.ok) return { ok: false, message: parsed.reason };
      const nowMs = Date.now();
      const todayKey = toTaipeiDateKey(nowMs);
      patchData((prev) => {
        const mergedHistory = mergeHistoryRuns(prev.history, parsed.history, 500);
        const mergedSnapshots = syncDailySnapshotsFromRuns(
          mergedHistory,
          mergeDailySnapshots(prev.dailySnapshots, parsed.dailySnapshots),
          todayKey,
          nowMs
        );
        const todayStats = summarizeDay(mergedHistory as Run[], todayKey);
        return {
          history: mergedHistory,
          dailySnapshots: mergedSnapshots,
          monthlyMaintenanceCosts: { ...prev.monthlyMaintenanceCosts, ...parsed.monthlyMaintenanceCosts },
          dayDate: todayKey,
          dayOrders: todayStats.orderCount,
          dayTotal: todayStats.grossIncome,
          ...(parsed.messageTemplates ? { messageTemplates: parsed.messageTemplates } : {}),
        };
      });
      return {
        ok: true,
        message: `已匯入 ${parsed.history.length} 筆戰績與 ${parsed.dailySnapshots.length} 筆每日快照（已自動去重合併）。`,
      };
    },
    [patchData]
  );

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
  const hudMode: HudMode = settings.hudMode;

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
  /** 上一次「自動帶出」的預估分鐘；使用者手動改過就不再覆蓋。 */
  const autoEstimateMinutesRef = useRef<string>('');
  /**
   * 算單面的「預估分鐘」輸入。
   *
   * 使用者手打的分鐘數一律視為人工判斷（manual），而且永久優先：
   * 之後金額再改，自動推估都不准蓋掉它。只有清空（或打回剛好等於自動值）才交還自動推估。
   * 這一步不能只做在編輯視窗——算單面才是主要輸入點，漏了它就等於手動值隨時會被歷史推估吃掉。
   */
  const handleEstTimeInputChange = useCallback((value: string) => {
    setEstTimeInput(value);
    setEstTimeSource(nextSourceOnTypedInput(value, autoEstimateMinutesRef.current));
  }, []);

  /** 點擊估時來源膠囊：在「平台時間／手動設定」間切換（讓使用者能明確標記平台實際顯示的 ETA）。 */
  const handleToggleEstTimeSource = useCallback(() => {
    setEstTimeSource((prev) => (prev === 'platform' ? 'manual' : 'platform'));
  }, []);
  /** 跑單結束後的「回到待機」計時器；開始新趟時要取消它。 */
  const resetRunTimerRef = useRef<number | null>(null);
  /** 已結算過的趟次鍵（runStartTime）：防止同一趟被重複寫入戰績。 */
  const finishedRunKeyRef = useRef<number | null>(null);
  /**
   * 回到前景時立刻把最新狀態推給原生端。
   * 背景期間 Android 會凍結 WebView，原生端因此收不到 payload；
   * 少了這一步，HUD 會一直顯示「主程式休眠」與舊資料，直到下一次狀態變化。
   */
  const forceHudSyncRef = useRef<() => void>(() => {});
  const hudShownRef = useRef(false);
  const hudDraftLoadedRef = useRef(false);
  const hudSeedBase = useMemo<Omit<HudPayloadSeed, 'hudPayloadSeq'>>(() => {
    const snapNow = Date.now();
    const initialRunElapsed = appState === 'running' && runStartTime ? Math.max(0, (snapNow - runStartTime) / 1000) : 0;
    return {
      mode: hudMode,
      hudState: appState === 'running' ? 'running' : 'idle',
      activeOrderId: activeOrder?.id,
      autoSimplified: hudAutoSimplified,
      uiAppliedSeq: hudSeqRef.current,
      hudScalePercent: settings.hudSizePercent,
      hudSizePercent: settings.hudSizePercent,
      hudLockDeviceAspect: false,
      hudWidthDp: hudLayout.widthDp,
      hudHeightDp: hudLayout.heightDp,
      idleInputMode: 'overlay_input',
      idleEvalLevel: idleEval.level,
      runningEvalLevel: idleEval.level,
      // 背景跑單期間改由原生 HudOverlayService.tickHudClock() 每秒自走計時，
      // 這裡只在狀態／訂單／設定變化時帶入當下基準秒數，不再每秒喚醒 startForegroundService。
      runElapsedSeconds: initialRunElapsed,
      projectedTotalSeconds: plannedMinutes * 60,
      variableCostPerKm,
      currentLeg: currentLegIndex + 1,
      totalLegs: Math.max(1, orders.length || batchCount),
      targetPerMinute,
      addOnTargetPerMinute: settings.addOnTargetPerMinute,
      hudOpacityPercent: settings.hudOpacityPercent,
      hudLightTheme: settings.lightTheme,
      hudDockSide: settings.hudDockSide,
      dilutionTolerance: settings.addOnDilutionPercent / 100,
      legAcceptedAt: appState === 'running' && activeOrder
        ? (activeOrder.acceptedAt ?? activeOrder.startTime ?? 0)
        : 0,
      legalPerMinute: rules.legalPerMinuteRate,
      legalFloor: rules.legalMinBasicRewardPerOrder,
      engineRevision,
      feeValue: appState === 'running' ? totalPlannedFee : feeValue,
      distanceKmValue: runDistanceKm,
      multiplierValue: Number(multiplier.toFixed(2)),
    };
  }, [
    hudMode,
    activeOrder,
    hudAutoSimplified,
    appState,
    settings.hudSizePercent,
    settings.addOnTargetPerMinute,
    settings.hudOpacityPercent,
    settings.lightTheme,
    settings.hudDockSide,
    settings.addOnDilutionPercent,
    hudLayout,
    idleEval.level,
    runStartTime,
    plannedMinutes,
    variableCostPerKm,
    currentLegIndex,
    orders,
    batchCount,
    totalPlannedFee,
    feeValue,
    runDistanceKm,
    rules,
    multiplier,
    targetPerMinute,
    engineRevision,
  ]);

  // 待機草稿的效率：報價 ÷ 預估分鐘（沒填時間就 0，畫面顯示 $0，不亂補 20 分）。
  const draftCpm = estMinutes > 0 ? feeValue / estMinutes : 0;

  // 一頁式算單頁的一行結論：法定下限 + 達標/差額（其餘明細收進「報酬明細」）。
  const legalSummary = useMemo(() => {
    if (idleEval.legalMinimumReward === null || idleEval.legalMinimumReward === undefined) {
      return '法定下限：待填時間';
    }
    const minimum = `$${idleEval.legalMinimumReward.toFixed(0)}`;
    if (idleEval.legalCheck === 'fixed-only') return `固定保障 ${minimum} · 待填時間`;
    if (idleEval.legalShortfall > 0) return `法定下限 ${minimum} · 少 $${idleEval.legalShortfall.toFixed(0)}`;
    return `法定下限 ${minimum} · 已達標`;
  }, [idleEval]);

  const hudDisplay = useMemo(() => {
    const snapNow = Date.now();
    const snapRunElapsed = appState === 'running' && runStartTime ? Math.max(0, (snapNow - runStartTime) / 1000) : 0;
    const snapLegElapsed = appState === 'running' && activeOrder
      ? Math.max(0, (snapNow - (activeOrder.acceptedAt || activeOrder.startTime || runStartTime || snapNow)) / 1000)
      : 0;
    return {
      runTime: formatStopwatch(snapRunElapsed),
      timeEfficiency: String(Math.round(appState === 'running' ? globalCpm : draftCpm)),
      distanceEfficiency: String(Math.round((appState === 'running' ? globalCpm : draftCpm) * 60)),
      distanceKm: runDistanceKm.toFixed(1),
      feeText: appState === 'running'
        ? `$${totalPlannedFee.toFixed(0)}`
        : feeValue > 0
          ? `$${feeValue.toFixed(0)}`
          : '--',
      orderText: appState === 'running'
        ? `${Math.min(currentLegIndex + 1, orders.length)}/${orders.length}`
        : feeValue > 0
          ? `${batchCount} 單`
          : '待命',
      estimatedKmText: idleEval.estimatedKm > 0 ? idleEval.estimatedKm.toFixed(1) : '--',
      legText: appState === 'running'
        ? `第 ${Math.min(currentLegIndex + 1, orders.length)} / ${orders.length} 單`
        : feeValue > 0
          ? `${batchCount} 單`
          : '待命',
      legElapsedText: appState === 'running' ? formatStopwatch(snapLegElapsed) : '--',
      legFeeText: appState === 'running'
        ? (activeOrder && activeOrder.fee > 0 ? `$${activeOrder.fee.toFixed(2)}` : '本單報價待補')
        : feeValue > 0
          ? `$${feeValue.toFixed(2)}`
          : '--',
      legTrialText: appState === 'running' && activeOrder
        ? `本單試算 $${minimumBasicRewardForOrder(snapLegElapsed, rules).toFixed(2)}`
        : '',
      legActualText: appState === 'running' && activeOrder
        ? `$${minimumBasicRewardForOrder(snapLegElapsed, rules).toFixed(2)}`
        : '--',
      legEstimateText: appState === 'running' && activeOrder && activeOrder.fee > 0
        ? `預估 $${activeOrder.fee.toFixed(2)}`
        : '',
      legEstMinutes: appState === 'running' && activeOrder ? Math.max(1, activeOrder.estTime) : 0,
      legEstSource: appState === 'running' && activeOrder ? normalizeEstimateSource(activeOrder.estTimeSource) : 'history',
      legModelMinutes: appState === 'running' && activeOrder && activeOrder.fee > 0
        ? estimateP80Minutes(activeOrder.fee)
        : 0,
      legP80Minutes: appState === 'running' && activeOrder && activeOrder.fee > 0
        ? estimateP80Minutes(activeOrder.fee)
        : 0,
      legP90Minutes: appState === 'running' && activeOrder && activeOrder.fee > 0
        ? estimateP90Minutes(activeOrder.fee)
        : 0,
      runTotalText: appState === 'running' ? `整趟 $${totalPlannedFee.toFixed(2)}` : '',
      isLastLeg,
      confirmLongPress: settings.longPressConfirmEnabled,
      editorAmount: feeInput,
      editorMinutes: estTimeInput,
      editorMinutesSource: estTimeSource,
      editorCount: batchCount,
    };
  }, [
    activeOrder,
    appState,
    batchCount,
    currentLegIndex,
    draftCpm,
    estTimeInput,
    estTimeSource,
    feeInput,
    feeValue,
    globalCpm,
    idleEval.estimatedKm,
    isLastLeg,
    orders,
    rules,
    runDistanceKm,
    runStartTime,
    settings.longPressConfirmEnabled,
    totalPlannedFee,
  ]);

  forceHudSyncRef.current = () => {
    hudSeqRef.current += 1;
    void updateHud(buildHudUpdatePayload(
      { ...hudSeedBase, hudPayloadSeq: hudSeqRef.current },
      hudDisplay
    )).catch(() => {});
  };

  const applyHudEditorDraft = useCallback((raw: unknown) => {
    const draft = parseStartDeliveryDraft(raw);
    if (!draft) return;
    const minutes = draft.minutes;
    const source = normalizeEstimateSource(draft.minutesSource);
    setFeeInput(draft.amount);
    setEstTimeInput(minutes);
    setEstTimeSource(source);
    setBatchCount(draft.count);
    autoEstimateMinutesRef.current = source === 'manual' ? '' : minutes;
  }, []);

  useEffect(() => {
    if (!hydrated || !isAndroidNative()) return;
    let cancelled = false;
    let subscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('editorDraftChanged', applyHudEditorDraft)
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    void getHudEditorDraft('start_delivery').then((draft) => {
      if (cancelled) return;
      if (draft === null) {
        setHudError(true);
      } else if (latestRunRef.current.appState === 'idle') {
        applyHudEditorDraft(draft);
      }
      hudDraftLoadedRef.current = true;
    });
    return () => {
      cancelled = true;
      void subscription?.remove();
    };
  }, [applyHudEditorDraft, hydrated]);

  useEffect(() => {
    if (!hydrated || !hudDraftLoadedRef.current || !isAndroidNative() || appState !== 'idle') return;
    void saveHudEditorDraft({
      kind: 'start_delivery',
      amount: feeInput,
      minutes: estTimeInput,
      minutesSource: estTimeSource,
      count: batchCount,
      updatedAt: Date.now(),
    }).then((ok) => {
      if (!ok) setHudError(true);
    });
  }, [appState, batchCount, estTimeInput, estTimeSource, feeInput, hydrated]);

  // 金額快捷 chips：依本機歷史（30 天，樣本不足 15 筆改看 90 天）統計前 4 名；
  // 只讀 data.history，任何新增／編輯／刪除單都會自動重算。
  // 同時經 HUD payload（feePresets）同步原生開單編輯器：自學習全平台共用一組。
  const feePresets = useMemo(() => computeFeePresets(data.history).presets, [data.history]);
  // 小費反推（2026-12-21 使用者設計）：輸入金額 − 分鐘階梯 = 15/30/50/100 → 小費；撞號給選項。
  const tipInference = useMemo(
    () => (feeValue > 0 ? inferTip(feeValue, { minutes: estMinutes > 0 ? estMinutes : null, presets: feePresets }) : null),
    [feeValue, estMinutes, feePresets]
  );
  // WO-C-1：前 15 名金額＋平均分鐘＋near/mid/far 分區，隨 HUD 同步給原生端耳側著色（C-2 消費；2026-12-21 前 10→前 15）。
  const feePresetStats = useMemo(() => computeFeePresetStats(data.history), [data.history]);
  // 夾單 Modal 的常用金額快選：沿用 HUD 同一份 feePresetStats（近期使用次數加權，多的排前面），
  // 只取前 6 顆（2 排 × 3 顆）塞進 3 欄大按鈕；沒有任何歷史資料時退回舊的靜態 feePresets。
  const addOnPresets = useMemo(
    () =>
      feePresetStats.length > 0
        ? feePresetStats.slice(0, 6)
        : feePresets.map((fee) => ({ fee, avgMinutes: 0 })),
    [feePresetStats, feePresets]
  );

  useEffect(() => {
    if (!hydrated || !isAndroidNative()) return;
    // A1（2026-11-16 使用者選定）：HUD 只在「離開主頁」時出現。
    // 主頁在前景 → 收掉浮窗；切到 foodpanda／桌面 → 顯示；回到主頁 → 立刻隱藏。
    // 仍由 WebView 端的 visibilitychange（isBackground）驅動；若實測發現背景時
    // WebView 被凍結導致浮窗沒出現，再改走 A2（由原生保存狀態並自行顯示）。
    if (!settings.hudEnabled || !hudPermission || !isBackground) {
      hudShownRef.current = false;
      hudDictionariesSentRef.current = false;
      void hideHud().catch(() => {});
      return;
    }
    hudShownRef.current = true;
    hudSeqRef.current += 1;
    const includeDictionaries = !hudDictionariesSentRef.current;
    hudDictionariesSentRef.current = true;
    const seedWithDicts: HudPayloadSeed = {
      ...hudSeedBase,
      hudPayloadSeq: hudSeqRef.current,
      // 自學習常用金額：隨每次 updateHud 同步，HUD 開單編輯器快捷鍵永遠是最新排名。
      feePresets: [...feePresets],
      // WO-C-1：前 15 名＋分鐘＋分區（舊原生忽略未知欄位，無副作用）。
      feePresetStats: [...feePresetStats],
      ...(includeDictionaries
        ? {
            commonStores: [...COMMON_STORES],
            storeRatios: Object.fromEntries(
              COMMON_STORES.map((prefix) => [prefix, STORE_TIME_RATIO[prefix]?.ratio ?? 1])
            ),
            storeSamples: Object.fromEntries(
              COMMON_STORES.map((prefix) => [prefix, STORE_TIME_RATIO[prefix]?.orders ?? 0])
            ),
          }
        : {}),
    };
    void updateHud(buildHudUpdatePayload(seedWithDicts, hudDisplay))
      .then(() => setHudError(false))
      .catch(() => setHudError(true));
  }, [hydrated, hudDisplay, hudPermission, settings.hudEnabled, hudSeedBase, feePresets, feePresetStats, isBackground]);

  // Read one action per interval so the next action sees the committed React state.
  handleHudActionRef.current = handleHudAction;
  useEffect(() => {
    if (!hydrated || !isAndroidNative()) return;
    let cancelled = false;
    let inFlight = false;
    const pump = async () => {
      // 已卸載就別再抽動作：抽了也只會被丟掉，等於把使用者的操作吃掉。
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        /**
         * bridge 的 promise 只有在 native 呼叫 __DSHResolve 時才會 settle；
         * WebView 被回收、重載或 webView == null 時永遠不回來 → inFlight 永久 true，
         * 之後所有 HUD 按鍵都像當機（native 卻仍顯示「已送出」）。加超時保險。
         */
        const action = await Promise.race([
          consumeHudAction(),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
        ]);
        if (!cancelled && action) handleHudActionRef.current(action);
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void pump(), 2500);
    // A1 之後 HUD 只在背景顯示，此時 WebView 的計時器會被系統節流，
    // 只靠 350ms 輪詢會讓「按了 HUD 卻要等好幾秒」甚至誤觸 4 秒無回應提示。
    // 原生每次 pushAction 都會廣播 hudEvent，收到就立刻抽一次（輪詢僅作備援）。
    let subscription: { remove: () => Promise<void> | void } | null = null;
    // hudEvent＝有動作排隊；heartbeat＝原生的每 10 秒叫醒訊號（背景節流時唯一會動的東西）。
    void addHudListener('hudEvent', () => void pump())
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    let heartbeatSubscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('heartbeat', () => void pump())
      .then((handle) => {
        heartbeatSubscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    void pump();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      void subscription?.remove();
      void heartbeatSubscription?.remove();
    };
  }, [hydrated]);

  /**
   * 原生 DeliveryEngine 的快照同步：
   * 1) HUD 上按開始／加單／下一站／完成 → 原生提交後廣播 engineSnapshot，這裡採用。
   * 2) App 回到前景時主動讀一次（可能在背景被 HUD 改過狀態）。
   */
  useEffect(() => {
    if (!hydrated || !isAndroidNative()) return;
    let subscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('engineSnapshot', (data) => adoptEngineSnapshot(data))
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    // 啟動時先排空原生 outbox（背景連跑未落帳的趟次），再同步目前快照。
    void drainPendingEngineRuns()
      .then(() => getEngineSnapshot())
      .then((snapshot) => adoptEngineSnapshot(snapshot))
      .catch(() => {});
    return () => {
      void subscription?.remove();
    };
  }, [hydrated, adoptEngineSnapshot, drainPendingEngineRuns]);

  useEffect(() => {
    if (!isAndroidNative()) return;
    void refreshHudPermission().catch(() => setHudError(true));
    const listener = addAppStateListener(({ isActive }) => {
      setIsBackground(!isActive);
      if (isActive) {
        void refreshHudPermission().catch(() => setHudError(true));
        // 回前景時向原生對帳靠邊側：背景凍結期間的廣播可能漏接，避免舊設定把 HUD 拉回去。
        void getHudDockSide()
          .then((side) => {
            if (side) updateSettings({ hudDockSide: side });
          })
          .catch(() => {});
        if (latestRunRef.current.appState === 'idle') {
          void getHudEditorDraft('start_delivery').then((draft) => {
            if (draft === null) setHudError(true);
            else applyHudEditorDraft(draft);
          });
        }
        const nextKey = toTaipeiDateKey(Date.now());
        if (nextKey) setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
        // 回前景時主動排空原生 outbox 並拉取最新引擎快照，避免背景凍結期間漏接廣播。
        void drainPendingEngineRuns()
          .then(() => getEngineSnapshot())
          .then((snapshot) => adoptEngineSnapshot(snapshot))
          .catch(() => {});
      }
    });
    return () => {
      void listener.then((handle) => handle.remove());
    };
  }, [adoptEngineSnapshot, applyHudEditorDraft, drainPendingEngineRuns, refreshHudPermission, updateSettings]);

  useEffect(() => {
    const enabled = shouldScheduleAutoSimplify({
      hudEnabled: settings.hudEnabled,
      mode: 'full',
      autoSimplifySeconds: settings.hudAutoSimplifySeconds,
      isBackground,
    });
    if (!enabled) {
      // #9：秒數設 0（不使用）時，展開仍有一段 20 秒保險；這裡先歸零會把它立刻撤銷，
      // 造成「按精簡泡泡後永遠回不去精簡」。只有非強制完整的情況才歸零。
      if (!hudForcedFull) {
        setHudAutoSimplified(false);
      }
      return;
    }
    if (hudForcedFull) return;
    // 已經是精簡版就不再排計時；等到使用者點開完整版（autoSimplified 變 false）才重新起算。
    if (hudAutoSimplified) return;
    const timer = window.setTimeout(() => setHudAutoSimplified(true), settings.hudAutoSimplifySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [isBackground, settings.hudAutoSimplifySeconds, settings.hudEnabled, hudAutoSimplified, hudForcedFull]);

  /**
   * HUD 開啟時要求「電池不受限制」。
   * 依 AOSP cached app freezer 與三星休眠機制，背景 App（含 WebView 的 JS）會被凍結，
   * HUD 就只剩空殼；各家懸浮窗 App 都靠這一步讓系統不要凍結自己。
   */
  useEffect(() => {
    if (!hydrated || !isAndroidNative() || !settings.hudEnabled) return;
    void requestBatteryExemption().catch(() => {});
  }, [hydrated, settings.hudEnabled]);

  /**
   * 使用者「碰」HUD（不一定是按按鈕）就算互動 → 重置回精簡的計時。
   * 原生端在 ACTION_DOWN 會廣播 hudTouch；沒有這個，碰完剛好 20 秒到就會被縮回。
   */
  useEffect(() => {
    if (!isAndroidNative()) return;
    let subscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('hudTouch', () => {
      if (!hudForcedFull) return;
      scheduleHudCollapse(settings.hudAutoSimplifySeconds > 0 ? settings.hudAutoSimplifySeconds : 20);
    })
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    return () => {
      void subscription?.remove();
    };
  }, [hudForcedFull, scheduleHudCollapse, settings.hudAutoSimplifySeconds]);

  useEffect(() => {
    if (!isAndroidNative()) return;
    let subscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('hudExpanded', () => {
      setHudAutoSimplified(false);
      setHudForcedFull(true);
      scheduleHudCollapse(settings.hudAutoSimplifySeconds > 0 ? settings.hudAutoSimplifySeconds : 20);
    })
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    return () => {
      void subscription?.remove();
    };
  }, [scheduleHudCollapse, settings.hudAutoSimplifySeconds]);

  /**
   * 待機 HUD 被拖到另一側吸附時，原生會廣播 hudDockSideChanged → 同步回「HUD 靠邊」設定。
   * 沒接這個事件的話，設定頁仍是舊側，下一份 payload（hudDockSide）一送來原生又把
   * HUD 拉回原本那側，等於待機時的拖曳吸附失效。
   */
  useEffect(() => {
    if (!isAndroidNative()) return;
    let subscription: { remove: () => Promise<void> | void } | null = null;
    void addHudListener('hudDockSideChanged', (data) => {
      const side = typeof data === 'string' ? data : (data as { side?: string } | null)?.side;
      if (side === 'left' || side === 'right') updateSettings({ hudDockSide: side });
    })
      .then((handle) => {
        subscription = handle as { remove: () => Promise<void> | void };
      })
      .catch(() => {});
    return () => {
      void subscription?.remove();
    };
  }, [updateSettings]);

  /** 啟動後向原生對帳靠邊側（native 是拖曳吸附的即時真相）。 */
  useEffect(() => {
    if (!hydrated || !isAndroidNative()) return;
    void getHudDockSide()
      .then((side) => {
        if (side) updateSettings({ hudDockSide: side });
      })
      .catch(() => {});
  }, [hydrated, updateSettings]);

  useEffect(() => {
    if (!hydrated) return;
    const syncDebugFlags = () => {
      const params = new URLSearchParams(window.location.search);
      setHudDebugVisible(params.get('hudDebug') === '1');
      if (params.has('hudOn')) updateSettings({ hudEnabled: params.get('hudOn') === '1' });
    };
    syncDebugFlags();
    window.addEventListener('deliveryHudDebugChanged', syncDebugFlags);
    return () => window.removeEventListener('deliveryHudDebugChanged', syncDebugFlags);
  }, [hydrated, updateSettings]);

  /**
   * HUD 動作入口：解析 → 去重 → 決策 → 執行。
   * 這裡刻意不直接 switch raw 字串，而是走 hud-controller 的純函式，
   * 這樣「重送的 next_leg 不會重複完成一單」與「idle 收到 complete 不會半套套用」
   * 都是可單元測試的行為，而不是散落在事件處理裡的 if。
   */
  function handleHudAction(event: QueuedHudAction) {
    // 有互動就代表使用者還在用 HUD，先取消「回精簡」計時；動作處理完再視情況重排。
    cancelHudCollapse();
    const raw = event.action;
    const action = parseHudAction(raw);
    /**
     * 舊的 stale_order 防護會把「原生死當下按的下一站」丟掉：
     * 背景被凍結時原生照樣排隊，但它的 activeOrderId 還是舊的，
     * JS 醒來一看到 orderId 不符就丟棄 → 使用者看到的就是「按了不會跳下一單」。
     * 改成：orderId 不符只記錄，不阻擋；重複送出仍由 action id 去重擋住。
     */
    const staleOrderHint = (action.kind === 'next_leg' || action.kind === 'complete_delivery')
      && event.orderId && event.orderId !== activeOrder?.id;
    const fallbackKey = [activeOrder?.id, action.kind, raw].join(':');
    if (!hudDeduperRef.current.accept(fallbackKey, Date.now(), event.id)) {
      setHudDiagnostics((prev) => ({
        ...prev,
        dropped: hudDeduperRef.current.droppedCount(),
        lastRaw: raw,
        lastIntent: 'dropped_duplicate',
      }));
      return;
    }
    if (staleOrderHint) {
      setHudDiagnostics((prev) => ({ ...prev, lastIntent: 'accepted:stale_order_hint' }));
    }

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
      lastIntent: intent.type === 'ignore' ? `ignore:${intent.reason}` : intent.type,
    }));

    switch (intent.type) {
      case 'start_delivery': {
        setFeeInput(intent.feeText);
        setBatchCount(intent.count);
        // HUD 有填「預估分鐘」就以 HUD 為準（主頁殘留的金額/時間不再被拿來補值）；
        // HUD 沒填（舊版兩段式字串）才退回主頁輸入或 20 分鐘。
        const quotedMinutes = Number(estTimeInput);
        const minutes = intent.minutes > 0
          ? intent.minutes
          : Number.isFinite(quotedMinutes) && quotedMinutes > 0
            ? quotedMinutes
            : 20;
        setEstTimeInput(String(minutes));
        // 分鐘數是 HUD 使用者自己填的 → manual；退回主頁值或預設 20 分鐘則維持原來源。
        const nextSource: EstimateSource = intent.minutes > 0 ? 'manual' : normalizeEstimateSource(estTimeSource);
        setEstTimeSource(nextSource);
        startDeliveryWith({
          fee: intent.feeText,
          count: intent.count,
          minutes,
          estTimeSource: nextSource,
          /*
           * 只有「四段」格式才相信第三段的接單偏移。
           * 三段舊格式（start_delivery:105|2|25）的 25 常被誤讀成「已接單 25 分鐘」，
           * 造成 HUD 一開就 25:00、金額直接跳上去。三段時一律用設定值（預設 30 秒）。
           */
          acceptOffsetSeconds: intent.acceptOffsetMinutes > 0 && (action.segments ?? 4) >= 4
            ? intent.acceptOffsetMinutes * 60
            : 0,
          fees: intent.fees,
        });
        break;
      }
      case 'complete_leg':
        /*
         * HUD 的「完成」要走跟主頁按鈕同一條路（handleLegComplete）。
         * 舊版直接呼叫 completeCurrentLeg，等於跳過 pendingUndo 的建立 ——
         * 在 HUD 上按完成完全沒有 8 秒復原機會，主頁按卻有，兩邊行為不一致。
         */
        handleLegComplete();
        break;
      case 'open_add_on':
        // 夾單在 HUD 內直接成立（2026-11-16 使用者要求「HUD 自行確認」），
        // 不再回主頁按第二次「確認夾單」；主頁的 modal 只給手動加單用。
        handleAddOnConfirm(intent.feeText, intent.count, intent.fees, intent.minutes);
        break;
      case 'expand_full': {
        // 精簡泡泡點一下一律展開完整版（含手動精簡），不再跳回主程式。
        setHudAutoSimplified(false);
        setHudForcedFull(true);
        /**
         * 展開後一定要能回到精簡版。
         * 先前只設 hudForcedFull=true 卻沒有回收，HUD 就永遠停在完整版
         * （使用者回報「精簡→完整→回精簡」流程沒完成）。
         * 這裡排一次性回收；設定為 0（不使用）時也給 20 秒保險。
         */
        /*
         * 展開後要能回到精簡版，但**不能在使用者操作途中縮回**：
         * 用可重置的閒置計時器，任何 HUD 動作都會重新起算；
         * 開啟編輯器（夾單／開始配送）時直接暫停，等確認或取消後再排。
         */
        scheduleHudCollapse(settings.hudAutoSimplifySeconds > 0 ? settings.hudAutoSimplifySeconds : 20);
        break;
      }
      default:
        break;
    }

    /**
     * 動作處理完的重排規則（#6）：
     * HUD 的夾單／開始配送已在原生端就地完成，不會有「編輯器關閉」事件回來，
     * 所以不能把它們排除在重排之外，否則展開後永遠不會回精簡版。
     */
    if (hudForcedFull) {
      scheduleHudCollapse(settings.hudAutoSimplifySeconds > 0 ? settings.hudAutoSimplifySeconds : 20);
    }
  }

  /**
   * 手動重試存檔。
   * 寫失敗時跑單資料會留在畫面上（不清），使用者按一下重試就能收尾，
   * 不必重跑一次配送、也不會產生重複的戰績。
   */
  const retrySave = useCallback(() => {
    if (!dataRef.current) return;
    if (!writeJson(DATA_KEY, dataRef.current)) {
      setSaveStatus('error');
      return;
    }
    if (pendingAckRunKeysRef.current.length > 0) {
      const keysToAck = pendingAckRunKeysRef.current.splice(0);
      for (const runKey of keysToAck) {
        void ackPendingRun(runKey);
      }
    }
    setSaveStatus('idle');
    const finalize = pendingFinalizeRef.current;
    if (finalize) {
      pendingFinalizeRef.current = null;
      finalize();
    }
  }, []);

  // ------------------------------------------------------------------- render
  // 單一事實來源：首頁與戰績頁統一由 Asia/Taipei 的 todayDateKey 聚合今日單數與收入，
  // 跨午夜、編輯、刪除與復原一律自動同步，不再使用易過期的獨立計數器。
  const todaySummary = useMemo(
    () => summarizeDay(data.history as Run[], todayDateKey),
    [data.history, todayDateKey]
  );
  const dayOrders = todaySummary.orderCount;
  const dayTotal = todaySummary.grossIncome;

  // 首次載入骨架：SSR 預渲染時 localStorage 還讀不到，若直接畫預設資料，
  // 使用者會先看到一閃的預設費率再跳成存檔內容（dejank Pattern 1/9）。
  // 等 hydrate 完成（下一個 effect）才畫真正介面，畫面只會出現骨架→內容一次。
  if (!hydrated) {
    return (
      <div className="app-shell bg-background" aria-busy="true" aria-live="polite">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]">
          <div className="h-9 w-36 animate-pulse rounded-lg bg-muted/60" />
          <div className="h-28 animate-pulse rounded-2xl bg-muted/50" />
          <div className="h-20 animate-pulse rounded-2xl bg-muted/40" />
          <div className="h-20 animate-pulse rounded-2xl bg-muted/40" />
          <div className="h-14 animate-pulse rounded-2xl bg-muted/30" />
          <span className="sr-only">載入中…</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`app-shell bg-background${settings.lightTheme ? ' theme-light' : ''}`}>
      {/*
        存檔狀態一定要看得到。以前寫失敗是靜靜吞掉，使用者以為存好了，
        結果戰績少一趟也查不出原因。現在失敗會停在畫面上並給重試。
      */}
      {saveStatus === 'error' ? (
        <div className="flex items-center justify-between gap-2 bg-destructive px-3 py-2 text-[11px] font-bold text-destructive-foreground">
          <span>戰績儲存失敗（資料仍保留，尚未清除）</span>
          <button
            type="button"
            onClick={retrySave}
            className="rounded-md bg-destructive-foreground/20 px-2 py-1 text-[11px] font-black"
          >
            重試儲存
          </button>
        </div>
      ) : saveStatus === 'saving' ? (
        <div className="bg-amber-500/20 px-3 py-2 text-[11px] font-bold text-amber-200">儲存戰績中…</div>
      ) : null}
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">目前車輛</p>
          <h1 className="truncate text-lg font-black leading-tight">{getVehicleDisplayName(activeVehicle)}</h1>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-border/70 bg-card px-3 py-1">
          <Gauge className="h-4 w-4 text-muted-foreground" />
          <span className="text-xs font-bold">{appState === 'running' ? '跑單中' : '待機'}</span>
        </div>
      </header>

      <main className="app-scroll mx-auto flex w-full max-w-2xl flex-col px-3 pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {tab === 'calculator' && appState !== 'running' && (
          <>
          <IdlePanel
            vehicleName={getVehicleDisplayName(activeVehicle)}
            dayOrders={dayOrders}
            dayTotal={dayTotal}
            batchCount={batchCount}
            handleBatchCountChange={handleBatchCountChange}
            feeInput={feeInput}
            setFeeInput={handleFeeInputChange}
            feeHint={feeInput.includes('.') ? '' : formatFeeInputHint(feeValue)}
            feeValue={feeValue}
            feePresets={feePresets}
            tipInference={tipInference}
            onApplyTip={(tip) => setTipInput(tip > 0 ? String(tip) : '')}
            estTimeInput={estTimeInput}
            setEstTimeInput={handleEstTimeInputChange}
            estTimeSource={estTimeSource}
            onToggleEstTimeSource={handleToggleEstTimeSource}
            lowFeeWarning={idleEval.lowFeeWarning}
            evalConfig={evalConfig}
            perMinute={draftCpm}
            perHour={draftCpm * 60}
            legalSummary={legalSummary}
            targetPerMinute={targetPerMinute}
            setTargetPerMinute={setTargetPerMinute}
            legalPerMinute={rules.legalPerMinuteRate}
            legalMinimum={estMinutes > 0 ? idleEval.legalMinimumReward ?? null : null}
            legalShortfall={idleEval.legalShortfall ?? 0}
            onStart={handleStartDelivery}
            onClear={handleClearInputs}
          >
           <OfferSummary
             evaluation={idleEval}
             hasQuote={feeValue > 0}
             placeholderRates={rules.placeholder}
             batchCount={batchCount}
             tipInput={tipInput}
             onTipChange={setTipInput}
             bonusInput={bonusInput}
             onBonusChange={setBonusInput}
             orderTimeInputs={orderTimeInputs}
             onOrderTimeChange={(index, value) => setOrderTimeInputs((current) => {
               const next = [...current];
               next[index] = value;
               return next;
             })}
             blacklistCheckInput={blacklistCheckInput}
             onBlacklistCheckChange={setBlacklistCheckInput}
             isBlacklisted={isBlacklisted}
           />
          </IdlePanel>
          </>
        )}

        {tab === 'calculator' && appState === 'running' && (
          <RunningPanel
            currentLegIndex={currentLegIndex}
            orders={orders}
            runStartTime={runStartTime}
            activeStartedAt={activeStartedAt}
            rules={rules}
            onEditOrder={handleEditOrder}
            onDeleteOrder={handleDeleteOrder}
            onSelectOrder={handleSelectOrder}
            // 夾單時要能在「算單面」直接完成任何一單，不用先跳去佇列頁。
            onDeliverOrder={handleDeliverOrder}
            globalEvalLevel={idleEval.level}
            globalCpm={globalCpm}
            totalPlannedFee={totalPlannedFee}
            activeFee={activeOrder?.fee ?? 0}
            activeEstTime={activeOrder?.estTime ?? 0}
            activeEstTimeSource={normalizeEstimateSource(activeOrder?.estTimeSource)}
            completedOrders={completedOrders}
            projectedRemainingSeconds={projectedRemainingSeconds}
            runLowFeeWarning={idleEval.lowFeeWarning}
            runMinExpectedFee={calcMinExpectedFee(batchCount, multiplier, orderType, rules)}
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
            tipInput={tipInput}
            onTipChange={setTipInput}
            bonusInput={bonusInput}
            onBonusChange={setBonusInput}
            handleLegCompleteWithUndo={handleLegCompleteWithUndo}
            handleLegComplete={handleLegComplete}
          />
        )}

        {tab === 'queue' && (
          <QueueView
            appState={appState}
            orders={orders}
            currentLegIndex={currentLegIndex}
            runStateRef={runStateRef}
            rules={rules}
            onEditOrder={handleEditOrder}
            onDeleteOrder={handleDeleteOrder}
            onReorderOrder={handleReorderOrder}
            onDeliverOrder={handleDeliverOrder}
            onSelectOrder={handleSelectOrder}
            onBackToCalculator={() => setTab('calculator')}
            targetPerMinute={targetPerMinute}
          />
        )}

        {tab === 'messages' && (
          <MessagesView
            templates={data.messageTemplates ?? []}
            orderNumber={messageOrderNumber}
            onOrderNumberChange={setMessageOrderNumber}
            onCreateTemplate={handleCreateMessageTemplate}
            onUpdateTemplate={handleUpdateMessageTemplate}
            onDeleteTemplate={handleDeleteMessageTemplate}
            onResetTemplates={handleResetMessageTemplates}
          />
        )}

        {tab === 'vehicles' && (
          <VehicleMaintenanceView
            vehicles={data.vehicles}
            activeVehicleId={data.activeVehicleId}
            vehicleVariableCostPerKm={variableCostPerKm}
            onChangeActiveVehicle={(id) => patchData({ activeVehicleId: id })}
            onAddVehicle={(vehicle) =>
              patchData((prev) => ({
                vehicles: [...prev.vehicles, vehicle],
                activeVehicleId: vehicle.id,
              }))
            }
            onUpdateVehicle={(id, patch) =>
              patchData((prev) => ({
                vehicles: prev.vehicles.map((vehicle) => (vehicle.id === id ? { ...vehicle, ...patch } : vehicle)),
              }))
            }
          />
        )}

        {tab === 'history' && data.history.length > 0 && (
          <Card className="mb-3 border-border bg-card">
            <CardContent className="space-y-1 p-3 text-xs">
              <p className="text-[11px] font-bold text-foreground/80">
                全部留存紀錄對照（共 {data.history.length} 趟）
              </p>
              <p className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">預估報酬合計（平台下單時顯示）</span>
                <span className="font-bold tabular-nums">{'$' + periodSummary.estimated.toFixed(2)}</span>
              </p>
              <p className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">依實際服務時間重算</span>
                <span className="tabular-nums">{'$' + periodSummary.actual.toFixed(2)}</span>
              </p>
              <p className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">平台補差額（實際 &gt; 預估）</span>
                <span className="font-bold tabular-nums text-primary">{'$' + periodSummary.adjustment.toFixed(2)}</span>
              </p>
              <p className="flex flex-wrap justify-between gap-2 text-muted-foreground">
                <span>跨行手續費（每期一次）</span>
                <span className="tabular-nums">{'-$' + periodSummary.bankFee.toFixed(2)}</span>
              </p>
              <p className="pt-1 text-[11px] text-muted-foreground">
                實拿估算：{'$' + (periodSummary.payout - periodSummary.bankFee).toFixed(2)}（不含小費與稅費）
              </p>
            </CardContent>
          </Card>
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
            handleExportBackupJson={() => {
              void handleExportBackupJson();
            }}
            handleImportBackupJson={handleImportBackupJson}
            handleNewShift={handleNewShift}
            handleUpdateRun={handleUpdateRun}
            handleUpdateOrderFee={handleUpdateOrderFee}
            handleUpdateOrdersFee={handleUpdateOrdersFee}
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
            settings={settings}
            hudAutoSimplifyOptions={HUD_AUTO_SIMPLE_SECONDS_OPTIONS}
            onUpdateSettings={updateSettings}
            onHudEnabledChange={(enabled) => void handleHudEnabledChange(enabled)}
            hudPermissionMissing={hudPermission === false}
            hudError={hudError}
            onResetShift={handleNewShift}
            onExportDailySnapshots={handleExportDailySnapshots}
            hudPreview={hudLayout}
            rulesVersion={rules.version}
            uiScaleOptions={UI_SCALE_OPTIONS}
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

      {/* 全域復原列：取消後 appState 已是 idle，所以不能掛在 RunningPanel 裡；位置置頂避免被鍵盤蓋住。 */}
      <UndoBar
        pendingUndo={pendingUndo}
        onUndo={handleUndo}
      />

      {(
        <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto grid w-full max-w-2xl grid-cols-6 gap-1 border-t border-white/10 bg-[hsl(240_6%_6%/0.96)] px-2 pb-[calc(0.4rem+env(safe-area-inset-bottom))] pt-1 backdrop-blur">
          {(
            [
              { key: 'calculator' as TabKey, label: '算單', icon: Calculator },
              { key: 'queue' as TabKey, label: '佇列', icon: ClipboardList },
              { key: 'messages' as TabKey, label: '訊息', icon: MessageSquare },
              { key: 'vehicles' as TabKey, label: '車輛', icon: Bike },
              { key: 'history' as TabKey, label: '戰績', icon: HistoryIcon },
              { key: 'settings' as TabKey, label: '設定', icon: SettingsIcon },
            ]
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-bold transition-colors duration-150 ${
                tab === key
                  ? 'bg-primary/15 text-primary ring-1 ring-primary/40 shadow-[0_0_18px_-6px_hsl(var(--primary))]'
                  : 'text-muted-foreground/80'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>
      )}

      {activeModal === 'addOn' && (
        <Modal
          title="夾單"
          onClose={() => {
            setActiveModal(null);
            setAddOnMinutesManual(false);
          }}
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">夾單金額</Label>
              <CentsInput
                type="tel"
                inputMode="numeric"
                value={addOnDraft.feeInput}
                onValueChange={(feeText) => {
                  // 夾單金額一改，只有未手動覆寫分鐘時才自動重算（人工優先）。
                  const estimated = estimateMinutesFromFee(parseFeeInput(feeText), rules);
                  setAddOnDraft((prev) => ({
                    ...prev,
                    feeInput: feeText,
                    minutes: !addOnMinutesManual && estimated > 0 ? String(estimated) : prev.minutes,
                  }));
                }}
                placeholder="輸入金額"
              />
              {addOnPresets.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold text-muted-foreground">常用金額（依使用次數排序，點一下帶入）</p>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="夾單常用金額">
                    {addOnPresets.map((preset) => {
                      const presetText = String(Math.round(preset.fee * 100));
                      const active = addOnDraft.feeInput === presetText;
                      return (
                        <Button
                          key={presetText}
                          type="button"
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          className={`h-12 flex-col gap-0 rounded-xl px-1 ${preset.fee >= 100 ? 'text-xs' : 'text-sm'} font-black leading-tight tabular-nums`}
                          onClick={() => {
                            const estimated = estimateMinutesFromFee(parseFeeInput(presetText), rules);
                            setAddOnDraft((prev) => ({
                              ...prev,
                              feeInput: presetText,
                              minutes: !addOnMinutesManual && estimated > 0 ? String(estimated) : prev.minutes,
                            }));
                          }}
                        >
                          <span>${preset.fee}</span>
                          {preset.avgMinutes > 0 ? (
                            <span className="text-[10px] font-semibold opacity-70">約 {Math.round(preset.avgMinutes)} 分</span>
                          ) : null}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                預估時間（分）
                <span className={`ml-1.5 text-[10px] ${addOnMinutesManual ? 'text-amber-300' : 'text-muted-foreground'}`}>
                  {addOnMinutesManual ? '手動設定' : '歷史參考'}
                </span>
              </Label>
              <Input
                type="tel"
                inputMode="numeric"
                value={addOnDraft.minutes}
                onChange={(event) => {
                  const cleaned = event.target.value.replace(/[^0-9]/g, '');
                  setAddOnMinutesManual(cleaned.trim().length > 0);
                  setAddOnDraft((prev) => ({ ...prev, minutes: cleaned }));
                }}
                placeholder="11"
              />
              <p className="text-[11px] text-muted-foreground">
                自動依金額估算（{describeTimeEstimateBasis(rules)}），手動改後不隨金額覆蓋。模型預估 {estimateP80Minutes(parseFeeInput(addOnDraft.feeInput))} 分（你 816 筆明細的 P80）。
              </p>
            </div>

            {/* 加單建議（自帶秒級時鐘，不再吃 page 的 now） */}
            <AddOnAdviceCard
              baseFee={totalPlannedFee}
              plannedMinutes={plannedMinutes}
              runStartTime={runStartTime}
              running={appState === 'running'}
              addFee={parseFeeInput(addOnDraft.feeInput)}
              addMinutes={Number(addOnDraft.minutes)}
              route={addOnRoute}
              targetPerMinute={settings.addOnTargetPerMinute}
              dilutionTolerance={settings.addOnDilutionPercent / 100}
              rules={rules}
            />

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
            <div className="sticky bottom-0 z-10 -mx-4 -mb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-border/60 bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2">
              <Button
                className="h-12 w-full rounded-xl text-base font-black"
                onClick={() => handleAddOnConfirm(addOnDraft.feeInput, addOnDraft.count, null, Number(addOnDraft.minutes) || 11, addOnMinutesManual)}
              >
                確認夾單
              </Button>
            </div>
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
              <CentsInput
                type="tel"
                inputMode="numeric"
                value={feeInput}
                onValueChange={setFeeInput}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">預估時間（分）</Label>
              <Input
                type="tel"
                inputMode="numeric"
                value={estTimeInput}
                onChange={(event) => {
                  const value = event.target.value;
                  setEstTimeInput(value);
                  // 使用者親手改的分鐘數 → manual，之後改金額或換店家都不再覆蓋它。
                  setEstTimeSource(Number(value) > 0 ? 'manual' : 'history');
                }}
              />
            </div>
            <Button
              className="h-11 w-full rounded-xl font-black"
              onClick={() => {
                const target = editingOrderIndex ?? currentLegIndex;
                const nextOrders = orders.map((order, index) =>
                  index === target
                    ? {
                        ...order,
                        fee: Number(feeInput || 0),
                        estTime: Number(estTimeInput || 0),
                        // 存檔時把來源一起寫進訂單，戰績才看得出這筆是手動還是推估。
                        estTimeSource: normalizeEstimateSource(estTimeSource),
                      }
                    : order
                );
                setOrders(nextOrders);
                setActiveModal(null);
                setEditingOrderIndex(null);
                // 改金額也要推給引擎，否則 HUD 完成時會用引擎記的舊金額結算，蓋掉剛改好的數字。
                syncEngineOrders(nextOrders, currentLegIndex);
              }}
            >
              儲存修改
            </Button>
          </div>
        </Modal>
      )}

      {hudDebugVisible && (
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
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3" onClick={onClose}>
      {/*
        小螢幕（含實機 3 倍密度）時內容會超出畫面底部，外層限高 + 內層可滾動，
        標題列固定在頂端，關閉鈕永遠點得到。
      */}
      <Card
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-hidden border-border/70 bg-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-border/50 px-4 py-2.5">
          <h2 className="text-base font-black">{title}</h2>
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={onClose} aria-label="關閉">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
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
        <CentsInput type="tel" inputMode="numeric" value={price} onValueChange={setPrice} />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs font-semibold">實收金額</Label>
        <CentsInput type="tel" inputMode="numeric" value={paid} onValueChange={setPaid} />
        <div className="flex flex-wrap gap-1.5 pt-1">
          {[500, 1000].map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={Number(paid) === preset ? 'default' : 'outline'}
              className="h-8 rounded-lg px-2.5 text-xs font-bold"
              onClick={() => setPaid(preset.toFixed(2))}
            >
              ${preset}
            </Button>
          ))}
        </div>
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