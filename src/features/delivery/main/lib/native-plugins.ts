/**
 * Capacitor / Android 原生橋接的型別與安全 no-op 實作。
 * 規則來源：V1.2.1.11 打包檔 `page-*.js` 內實際使用的 plugin 介面
 * （`registerPlugin('HudOverlay' | 'CsvExport' | 'LocationTracker' | 'App')` 與各方法 payload），
 * 以及交接檔 §2.4（HUD 焦點 / seq / 診斷）與 03-android-hud-gps.md 的 fallback 規則。
 * 重要：本專案未安裝 `@capacitor/core`，因此這裡**不 import** 任何套件，
 * 改為在執行期偵測 `globalThis.Capacitor`；偵測不到就回傳 no-op 實作，
 * 讓瀏覽器 / SSR / Next build 都能安全執行（絕不 throw）。
 * 所有原生呼叫都走本模組的具名匯出，UI 不直接呼叫 plugin。
 */
import type {
  VehicleProfile,
  OfferEvalLevel,
  PowerMode,
} from '@/features/delivery/main/types';

/** HUD 版型：完整版（多欄位）與精簡版（只有數字、正圓）。 */
export type HudMode = 'simple' | 'full';
/** HUD 顯示狀態。 */
export type HudState = 'idle' | 'running';
/** 待命時的輸入方式：直接在 overlay 輸入，或回到主程式輸入。 */
export type HudIdleInputMode = 'overlay_input' | 'quick_return';

/** Capacitor 執行期物件（只宣告我們會用到的部分）。 */
interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  registerPlugin?: (name: string) => unknown;
}

/** 取得 Capacitor 執行期物件；不存在時回 null（瀏覽器情境）。 */
const getCapacitorRuntime = (): CapacitorRuntime | null => {
  try {
    const scope = globalThis as unknown as { Capacitor?: CapacitorRuntime };
    const runtime = scope.Capacitor;
    return runtime && typeof runtime === 'object' ? runtime : null;
  } catch {
    return null;
  }
};

/** 是否在 Android 原生殼內執行（Web 一律回 false）。 */
export const isAndroidNative = (): boolean => {
  try {
    const runtime = getCapacitorRuntime();
    if (!runtime) return false;
    const isNative =
      typeof runtime.isNativePlatform === 'function' ? Boolean(runtime.isNativePlatform()) : false;
    const platform = typeof runtime.getPlatform === 'function' ? runtime.getPlatform() : '';
    return isNative && platform === 'android';
  } catch {
    return false;
  }
};

/** 目前的平台字串（瀏覽器回 'web'）。 */
export const getNativePlatform = (): string => {
  try {
    const runtime = getCapacitorRuntime();
    if (!runtime || typeof runtime.getPlatform !== 'function') return 'web';
    return runtime.getPlatform() || 'web';
  } catch {
    return 'web';
  }
};

const pluginCache = new Map<string, unknown>();

/** 取得原生 plugin proxy；非原生環境或取得失敗時回 null。 */
const resolvePlugin = <TPlugin>(name: string): TPlugin | null => {
  if (!isAndroidNative()) return null;
  const cached = pluginCache.get(name);
  if (cached) return cached as TPlugin;
  try {
    const runtime = getCapacitorRuntime();
    if (!runtime || typeof runtime.registerPlugin !== 'function') return null;
    const plugin = runtime.registerPlugin(name);
    if (!plugin || typeof plugin !== 'object') return null;
    pluginCache.set(name, plugin);
    return plugin as TPlugin;
  } catch {
    return null;
  }
};

/** Capacitor listener 控制代碼。 */
export interface PluginListenerHandle {
  remove: () => Promise<void>;
}

/** 建立 no-op listener。 */
const createNoopListenerHandle = (): Promise<PluginListenerHandle> =>
  Promise.resolve({ remove: () => Promise.resolve() });

/* -------------------------------------------------------------------------- */
/* HudOverlay                                                                  */
/* -------------------------------------------------------------------------- */

/** showHud / updateHud 共用的基礎 payload（欄位與原生效能契約一致）。 */
export interface HudBasePayload {
  /** JS 端送出的序號，用於偵測重複 / 跳號。 */
  hudPayloadSeq: number;
  /** JS 端已套用的 UI 序號。 */
  uiAppliedSeq: number;
  /** 送出時間戳（ms）。 */
  updatedAt: number;
  mode: HudMode;
  hudState: HudState;
  activeOrderId?: string;
  autoSimplified?: boolean;
  hudScalePercent: number;
  hudSizePercent: number;
  hudLockDeviceAspect: boolean;
  hudWidthDp: number;
  hudHeightDp: number;
  idleInputMode: HudIdleInputMode;
  idleEvalLevel: OfferEvalLevel;
  runningEvalLevel: OfferEvalLevel;
  runElapsedSeconds: number;
  projectedTotalSeconds: number;
  variableCostPerKm: number;
  currentLeg: number;
  totalLegs: number;
  /** 原生自主計時：本單接單時間（epoch ms）、每分鐘法定費率、每單地板。 */
  legAcceptedAt?: number;
  legalPerMinute?: number;
  legalFloor?: number;
  /** 前端最近採用的原生引擎版本號（防遲到舊 payload 把已待機的 HUD 拉回跑單中）。 */
  engineRevision?: number;
  commonStores?: string[];
  storeRatios?: Record<string, number>;
  storeSamples?: Record<string, number>;
  /** 自學習常用金額（前 4 名，隨 payload 同步；原生 HUD 開單編輯器快捷按鍵用）。 */
  feePresets?: number[];
  /** WO-C-1：前 10 名金額＋平均分鐘＋near/mid/far 分區（選填；原生 HUD 耳側著色用）。 */
  feePresetStats?: Array<{ fee: number; avgMinutes: number; zone: string }>;
  targetPerMinute?: number;
  addOnTargetPerMinute?: number;
  hudOpacityPercent?: number;
  hudDockSide?: 'left' | 'right';
  dilutionTolerance?: number;
  feeValue: number;
  distanceKmValue: number;
  multiplierValue: number;
}

/** showHud 只需要基礎 payload。 */
export type HudShowPayload = HudBasePayload;

/** updateHud 額外帶上顯示文字（原生端直接畫字，不再算數學）。 */
export interface HudUpdatePayload extends HudBasePayload {
  runTime: string;
  timeEfficiency: string;
  distanceEfficiency: string;
  distanceKm: string;
  feeText: string;
  orderText: string;
  estimatedKmText: string;
  /** 眼前這一單（完整版 HUD 主區塊）：第幾單／本單已服務／本單報價／本單試算。 */
  legText?: string;
  legElapsedText?: string;
  legFeeText?: string;
  legTrialText?: string;
  /** 實際金額（HUD 大字）：從 45 元起、隨服務時間增加。 */
  legActualText?: string;
  /** 預估金額（第二行）。 */
  legEstimateText?: string;
  /** 本單預估分鐘（平台／手動／歷史）與來源、模型 P80/P90 分鐘。 */
  legEstMinutes?: number;
  legEstSource?: string;
  legModelMinutes?: number;
  legP80Minutes?: number;
  legP90Minutes?: number;
  /** 整趟金額（次要行）。 */
  runTotalText?: string;
  isLastLeg: boolean;

  /** 長按確認（完成／取消）是否生效。 */
  confirmLongPress?: boolean;
  /** 雙向草稿：主頁目前的金額／預估分鐘／單數，HUD 編輯器開啟時接續。 */
  editorAmount?: string;
  editorMinutes?: string;
  editorMinutesSource?: string;
  editorCount?: number;
}

/** 權限查詢結果。 */
export interface OverlayPermissionResult {
  granted: boolean;
}

/** HUD 診斷資料（欄位皆為選填，原生版本可能增減）。 */
export interface HudDiagnosticsResult {
  overlay?: {
    nativeAppliedSeq?: number;
    logs?: string[];
    [key: string]: unknown;
  };
  location?: {
    logs?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** HUD 傳回來的動作（由 JS 端 drain 後執行）。 */
export interface HudAction {
  /** 例如 'start_delivery:105.00|2'、'next_leg'、'complete_delivery'。 */
  action: string;
  id?: string;
  orderId?: string;
}

export interface HudEditorDraft {
  kind: 'start_delivery' | 'add_on';
  amount: string;
  minutes: string;
  minutesSource: string;
  count: number;
  updatedAt?: number;
}

/** 原生 SQLite outbox 內待前端落帳的已完成趟次。 */
export interface PendingEngineRun {
  runKey: string;
  payload: unknown;
  createdAt: number;
}

/** HudOverlay plugin 介面。 */
export interface HudOverlayPlugin {
  showHud: (payload: HudShowPayload) => Promise<void>;
  updateHud: (payload: HudUpdatePayload) => Promise<void>;
  hideHud: () => Promise<void>;
  requestOverlayPermission: () => Promise<OverlayPermissionResult>;
  /**
   * 要求「電池不受限制」（Android 的 ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS）。
   * 背景凍結（cached app freezer／三星休眠）會讓 WebView 的 JS 停擺；
   * 已設定的 App 才不會被當成可凍結的候選，是各家懸浮窗 App 的標準做法。
   */
  requestBatteryExemption: () => Promise<{ ignoring: boolean }>;
  /** 讀取原生配送狀態機快照（唯一真相）。 */
  getEngineSnapshot: () => Promise<unknown>;
  /** 讀取／保存 HUD 編輯器草稿，切回主畫面或重建 HUD 時保留尚未確認的輸入。 */
  getEditorDraft: (args: { kind: HudEditorDraft['kind'] }) => Promise<Partial<HudEditorDraft> | null>;
  saveEditorDraft: (draft: HudEditorDraft) => Promise<boolean>;
  /** 取出背景期間尚未落帳的已完成趟次（outbox）。 */
  listPendingRuns: () => Promise<PendingEngineRun[]>;
  /** 確認前端已成功寫入 localStorage，從原生 outbox 移除該趟次。 */
  ackPendingRun: (args: { runKey: string }) => Promise<{ ok: boolean }>;
  /** 測試可觀測性：把事件寫進 logcat（tag=JsEvent）。 */
  reportEvent: (args: { name: string; detail?: string }) => Promise<unknown>;
  /** 送命令進原生狀態機（action + payload + commandId）。 */
  runEngineCommand: (args: { action: string; commandId?: string; payload?: string }) => Promise<unknown>;
  /** 重置原生狀態機（回到待機）。 */
  resetEngine: () => Promise<unknown>;
  checkPermission: () => Promise<OverlayPermissionResult>;
  /** 原生目前記住的 HUD 靠邊側（前端啟動／回前景時對帳用）。 */
  getHudDockSide: () => Promise<{ side?: 'left' | 'right' }>;
  getDiagnostics: (options?: { limit?: number }) => Promise<HudDiagnosticsResult>;
  consumeHudAction: () => Promise<HudAction>;
  addListener: (
    eventName: string,
    handler: (data: unknown) => void
  ) => Promise<PluginListenerHandle>;
}

/** 瀏覽器下的 HUD no-op：全部安全解析，不做事、不 throw。 */
const browserHudOverlay: HudOverlayPlugin = {
  showHud: () => Promise.resolve(),
  updateHud: () => Promise.resolve(),
  hideHud: () => Promise.resolve(),
  requestOverlayPermission: () => Promise.resolve({ granted: false }),
  requestBatteryExemption: () => Promise.resolve({ ignoring: false }),
  getEngineSnapshot: () => Promise.resolve(null),
  getEditorDraft: () => Promise.resolve({}),
  saveEditorDraft: () => Promise.resolve(true),
  listPendingRuns: () => Promise.resolve([]),
  ackPendingRun: () => Promise.resolve({ ok: false }),
  reportEvent: () => Promise.resolve(null),
  runEngineCommand: () => Promise.resolve(null),
  resetEngine: () => Promise.resolve(null),
  checkPermission: () => Promise.resolve({ granted: false }),
  getHudDockSide: () => Promise.resolve({ side: 'right' as const }),
  getDiagnostics: () => Promise.resolve({}),
  consumeHudAction: () => Promise.resolve({ action: '' }),
  addListener: () => createNoopListenerHandle(),
};

/** 取得 HUD 橋接（原生或 no-op）。 */
export const getHudOverlay = (): HudOverlayPlugin =>
  resolvePlugin<HudOverlayPlugin>('HudOverlay') ?? browserHudOverlay;

/** 顯示 HUD（瀏覽器下 no-op）。 */
export const showHud = (payload: HudShowPayload): Promise<void> =>
  getHudOverlay().showHud(payload);

/** 更新 HUD（瀏覽器下 no-op）。 */
export const updateHud = (payload: HudUpdatePayload): Promise<void> =>
  getHudOverlay().updateHud(payload);

/** 隱藏 HUD（瀏覽器下 no-op）。 */
export const hideHud = (): Promise<void> => getHudOverlay().hideHud();

/** 請求懸浮權限。 */
export const requestOverlayPermission = (): Promise<OverlayPermissionResult> =>
  getHudOverlay().requestOverlayPermission();

/** 查詢懸浮權限。 */
export const checkOverlayPermission = (): Promise<OverlayPermissionResult> =>
  getHudOverlay().checkPermission();

/**
 * 請求「電池不受限制」。
 * 依 AOSP cached app freezer 與三星休眠機制，背景 App 會被凍結，
 * WebView 的 JS 一停，HUD 就只剩空殼（使用者看到的就是當機）。
 */
/** 讀取原生狀態機快照；瀏覽器或失敗時回 null。 */
export const getEngineSnapshot = async (): Promise<unknown> => {
  try {
    return await getHudOverlay().getEngineSnapshot();
  } catch {
    return null;
  }
};

export const getHudEditorDraft = async (
  kind: HudEditorDraft['kind']
): Promise<Partial<HudEditorDraft> | null> => {
  try {
    return await getHudOverlay().getEditorDraft({ kind });
  } catch {
    return null;
  }
};

export const saveHudEditorDraft = async (draft: HudEditorDraft): Promise<boolean> => {
  try {
    await getHudOverlay().saveEditorDraft(draft);
    return true;
  } catch {
    return false;
  }
};

/** 取出原生 outbox 中待落帳的已完成趟次；瀏覽器或失敗時回空陣列。 */
export const listPendingRuns = async (): Promise<PendingEngineRun[]> => {
  try {
    const list = await getHudOverlay().listPendingRuns();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

/** 確認某筆 outbox 已成功落地至 localStorage，通知原生移除。 */
export const ackPendingRun = async (runKey: string): Promise<boolean> => {
  if (!runKey) return false;
  try {
    const res = await getHudOverlay().ackPendingRun({ runKey });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
};

/** 重置原生狀態機。 */
export const runEngineCommand = async (args: {
  action: string;
  commandId?: string;
  payload?: string;
}): Promise<unknown> => {
  try {
    return await getHudOverlay().runEngineCommand(args);
  } catch {
    return null;
  }
};

export const reportEvent = async (name: string, detail?: string): Promise<void> => {
  try {
    await getHudOverlay().reportEvent({ name, detail });
  } catch {
    // 測試用，失敗不影響功能。
  }
};

export const resetEngineState = async (): Promise<unknown> => {
  try {
    return await getHudOverlay().resetEngine();
  } catch {
    return null;
  }
};

export const requestBatteryExemption = (): Promise<{ ignoring: boolean }> => {
  try {
    return getHudOverlay().requestBatteryExemption();
  } catch {
    return Promise.resolve({ ignoring: false });
  }
};

/** 取回 HUD 診斷（失敗時回空物件，避免拖垮 UI）。 */
export const getHudDiagnostics = async (
  options?: { limit?: number }
): Promise<HudDiagnosticsResult> => {
  try {
    return await getHudOverlay().getDiagnostics(options);
  } catch {
    return {};
  }
};

/** 讀原生目前記住的 HUD 靠邊側；拿不到時回 null。 */
export const getHudDockSide = async (): Promise<'left' | 'right' | null> => {
  try {
    const result = await getHudOverlay().getHudDockSide();
    return result?.side === 'left' || result?.side === 'right' ? result.side : null;
  } catch {
    return null;
  }
};

/** 取出帶識別碼與站點的 HUD 動作；佇列為空時回 null。 */
export const consumeHudAction = async (): Promise<HudAction | null> => {
  try {
    const result = await getHudOverlay().consumeHudAction();
    return typeof result?.action === 'string' && result.action.trim() ? result : null;
  } catch {
    return null;
  }
};

/** 訂閱 HUD 事件（原生回傳 listener handle）。 */
export const addHudListener = (
  eventName: string,
  handler: (data: unknown) => void
): Promise<PluginListenerHandle> => {
  try {
    return getHudOverlay().addListener(eventName, handler);
  } catch {
    return createNoopListenerHandle();
  }
};

/**
 * `addListener` 的別名（原始程式碼是 `HudOverlay.addListener(...)`）。
 * 提供頂層同名匯出，讓呼叫端不必記得前綴。
 */
export const addListener = addHudListener;

/* -------------------------------------------------------------------------- */
/* CsvExport                                                                   */
/* -------------------------------------------------------------------------- */

export interface CsvExportOptions {
  filename: string;
  content: string;
}

export interface CsvExportResult {
  success: boolean;
  /** 失敗原因；瀏覽器 no-op 時為 'not_android'。 */
  reason?: string;
  /** 實際寫出的路徑（原生端可能提供）。 */
  path?: string;
}

export interface CsvExportPlugin {
  exportCsv: (options: CsvExportOptions) => Promise<CsvExportResult>;
}

/** 瀏覽器下不做事：回報 success: false 而不是 throw（呼叫端已有 web 下載 fallback）。 */
const browserCsvExport: CsvExportPlugin = {
  exportCsv: () => Promise.resolve({ success: false, reason: 'not_android' }),
};

/** CSV 匯出橋接；`CsvExport.exportCsv({filename, content})` 為元件實際用法。 */
export const CsvExport: CsvExportPlugin =
  resolvePlugin<CsvExportPlugin>('CsvExport') ?? browserCsvExport;

/* -------------------------------------------------------------------------- */
/* LocationTracker                                                             */
/* -------------------------------------------------------------------------- */

export interface LocationSnapshot {
  distanceKm: number;
  /** 最後一次定位時間戳（ms）。 */
  lastFixAt?: number;
  /** 最後一次定位精度（m）。 */
  lastAccuracyM?: number;
  [key: string]: unknown;
}

export interface PermissionEnsureResult {
  granted: boolean;
  [key: string]: unknown;
}

export interface LocationTrackerPlugin {
  ensurePermissions: () => Promise<PermissionEnsureResult>;
  startTracking: () => Promise<void>;
  stopTracking: () => Promise<void>;
  resetTracking: () => Promise<void>;
  getSnapshot: () => Promise<LocationSnapshot>;
  openAppSettings: () => Promise<void>;
}

const browserLocationTracker: LocationTrackerPlugin = {
  ensurePermissions: () => Promise.resolve({ granted: false }),
  startTracking: () => Promise.resolve(),
  stopTracking: () => Promise.resolve(),
  resetTracking: () => Promise.resolve(),
  getSnapshot: () => Promise.resolve({ distanceKm: 0 }),
  openAppSettings: () => Promise.resolve(),
};

/** Android 的定位追蹤由 WebView 負責；原生 shell 提供權限及設定頁。 */
export const LocationTracker: LocationTrackerPlugin =
  resolvePlugin<LocationTrackerPlugin>('LocationTracker') ?? browserLocationTracker;

/* -------------------------------------------------------------------------- */
/* App                                                                         */
/* -------------------------------------------------------------------------- */

export interface AppStateChangeEvent {
  isActive: boolean;
}

export interface AppPlugin {
  addListener: (
    eventName: 'appStateChange' | string,
    handler: (event: AppStateChangeEvent) => void
  ) => Promise<PluginListenerHandle>;
}

const browserApp: AppPlugin = {
  addListener: () => createNoopListenerHandle(),
};

/** App 生命週期橋接（前景/背景切換）。 */
export const App: AppPlugin = resolvePlugin<AppPlugin>('App') ?? browserApp;

/** 訂閱前景/背景切換。 */
export const addAppStateListener = (
  handler: (event: AppStateChangeEvent) => void
): Promise<PluginListenerHandle> => {
  try {
    return App.addListener('appStateChange', handler);
  } catch {
    return createNoopListenerHandle();
  }
};

/* -------------------------------------------------------------------------- */
/* 便利組裝                                                                     */
/* -------------------------------------------------------------------------- */

/** 建立 HUD payload 的輸入（其餘欄位由呼叫端決定）。 */
export interface HudPayloadSeed {
  mode: HudMode;
  hudState: HudState;
  activeOrderId?: string;
  autoSimplified?: boolean;
  hudPayloadSeq: number;
  uiAppliedSeq: number;
  hudScalePercent: number;
  hudSizePercent: number;
  hudLockDeviceAspect: boolean;
  hudWidthDp: number;
  hudHeightDp: number;
  idleInputMode: HudIdleInputMode;
  idleEvalLevel: OfferEvalLevel;
  runningEvalLevel: OfferEvalLevel;
  runElapsedSeconds: number;
  projectedTotalSeconds: number;
  variableCostPerKm: number;
  currentLeg: number;
  totalLegs: number;
  legAcceptedAt?: number;
  legalPerMinute?: number;
  legalFloor?: number;
  engineRevision?: number;
  commonStores?: string[];
  storeRatios?: Record<string, number>;
  storeSamples?: Record<string, number>;
  /** 自學習常用金額（前 4 名，隨 payload 同步；原生 HUD 開單編輯器快捷按鍵用）。 */
  feePresets?: number[];
  /** WO-C-1：前 10 名金額＋平均分鐘＋near/mid/far 分區（選填；原生 HUD 耳側著色用）。 */
  feePresetStats?: Array<{ fee: number; avgMinutes: number; zone: string }>;
  targetPerMinute?: number;
  addOnTargetPerMinute?: number;
  hudOpacityPercent?: number;
  dilutionTolerance?: number;
  feeValue: number;
  distanceKmValue: number;
  multiplierValue: number;
}

/** 補上 updatedAt 後產生完整 showHud payload。 */
export const buildHudShowPayload = (
  seed: HudPayloadSeed,
  now: number = Date.now()
): HudShowPayload => ({ ...seed, updatedAt: now });

/** 補上 updatedAt 後產生完整 updateHud payload。 */
export const buildHudUpdatePayload = (
  seed: HudPayloadSeed,
  display: Omit<HudUpdatePayload, keyof HudPayloadSeed | 'updatedAt'>,
  now: number = Date.now()
): HudUpdatePayload => ({ ...seed, ...display, updatedAt: now });

/** 車輛設定給 HUD 顯示時需要的欄位（保留給頁面組 payload 用）。 */
export interface HudVehicleSummary {
  powerMode: PowerMode;
  name: string;
  variableCostPerKm: number;
}

/** 由車輛設定檔產生 HUD 用的摘要（每公里成本由呼叫端算好傳入以免循環依賴）。 */
export const buildHudVehicleSummary = (
  vehicle: VehicleProfile | null | undefined,
  variableCostPerKm: number
): HudVehicleSummary => ({
  powerMode: vehicle?.powerMode ?? 'gas',
  name: vehicle?.name ?? '',
  variableCostPerKm: Number.isFinite(variableCostPerKm) ? variableCostPerKm : 0,
});