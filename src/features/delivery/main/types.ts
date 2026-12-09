/**
 * 接單輔助程式的主領域型別（單一事實來源）。
 * 規則來源：產品說明書 v1.2.1.11 §4/§6/§8、交接檔 §2.4/§2.5，以及 V1.2.1.11 打包後
 * `_next/static/chunks/app/page-*.js` 中實際落地的資料形狀（Order / Run / VehicleProfile 等）。
 * 本檔刻意只放型別與極少量常數陣列，不引入 React、不碰 localStorage，
 * 讓 `main/lib/*` 與 `src/app/page.tsx` 可以共用同一組契約。
 */

import type { EstimateSource } from './lib/estimate-source';

/** 待機評估用的評級（對應歷史元件 globalEvalLevel；'neutral' 代表資料不足無法評分）。 */
export type OfferEvalLevel = 'good' | 'consider' | 'reject' | 'neutral';

/** 訂單情境：單筆、疊單、夾單。 */
export type OrderType = 'single' | 'stack' | 'addon';

/**
 * 站點狀態：'active' 是目前正在跑的那一站，'pending' 是排隊中，'completed' 已送達。
 * 注意這不是兩態——原始 page.tsx 建立訂單時第一站固定為 'active'。
 */
export type OrderStatus = 'active' | 'pending' | 'completed';

/** App 高層狀態。 */
export type DeliveryAppState = 'idle' | 'running' | 'summary';

/** 動力模式（決定成本模型）。 */
export type PowerMode = 'gas' | 'ev_flat' | 'ev_metered';

/** 車輛代號與戰績中的車輛關聯。 */
export const VEHICLE_IDS = ['vehicle1', 'vehicle2', 'ionex-mig9'] as const;
/** 車輛 ID 可由使用者新增；VEHICLE_IDS 僅保留舊版預設 ID。 */
export type VehicleId = string;

/** 距離來源；'estimated' 代表用隱藏里程費回推，不是 GPS 實測。 */
export type DistanceSource = 'gps' | 'estimated' | 'unavailable';

/** 預估時間的來源；定義在 estimate-source.ts（純函式層），這裡只轉出型別。 */
export type { EstimateSource } from './lib/estimate-source';

/** 訂單（跑單中的單一待送站點）。 */
export interface Order {
  id: string;
  /** 這一單的實收金額（元）。 */
  fee: number;
  /** 預估時間（分）。 */
  estTime: number;
  /**
   * 這個 estTime 是「誰決定的」：
   * - 'platform'：平台顯示的時間
   * - 'history'：依歷史報酬資料推的參考值（自動）
   * - 'manual'：使用者自己改的 → 之後任何自動計算都不得覆蓋
   * 沒標示時視為自動（等同 'history'）。
   */
  estTimeSource?: EstimateSource;
  status: OrderStatus;
  /** 開始跑這一站的時間戳（ms）；0 代表還沒開始。 */
  startTime: number;
  acceptedAt?: number;
  /** 實際花費秒數；未送達時為 0。 */
  actualDuration: number;
  /**
   * 逐單金額是不是「整批總額 ÷ 單數」分攤出來的（使用者只輸入一個總額）。
   * true 時畫面要標「分攤估計」，提醒拿到平台明細後逐筆補正。
   */
  feeSplit?: boolean;
}

/** 歷史紀錄裡每一單的拆分。 */
export interface RunBreakdownItem {
  fee: number;
  /** 秒。 */
  duration: number;
  /** 元/分。 */
  cpm: number;
  /**
   * 該單的服務分鐘（專法第 3 條：未滿 30 秒不計、滿 30 秒進 1 分鐘）。
   * 疊單／夾單的每一單都要分開算，方便日後對帳。
   */
  serviceMinutes?: number;
  /** 該單法定基本報酬下限（max(45, 每分鐘費率 × 分鐘)，進位到 0.1）。 */
  legalMinimum?: number;
  /** 平台給該單的報酬（本程式拆分後的報價）。 */
  payout?: number;
  /** 下限 − 報價（正值＝平台少給、可主張的差額）。 */
  shortfall?: number;
  /** 該單接單時間（epoch ms）。 */
  acceptedAt?: number;
  /** 該單完成時間（epoch ms）。 */
  completedAt?: number;
  /**
   * 該單最終採用的預估時間來源。
   * 寫進戰績是為了日後能回頭檢查「手動值 vs 歷史推估」的偏差，不能用猜的。
   */
  estimateSource?: EstimateSource;
}

/** 一趟（班次內的單次配送）歷史紀錄；`id` 是建立時的 ISO 時間字串。 */
export interface Run {
  id: string;
  /** 顯示用的 HH:mm。 */
  time: string;
  fee: number;
  /** 實際總秒數。 */
  duration: number;
  /** 預估總秒數（60 × 預估分鐘）。 */
  estimatedDuration: number;
  estKm: number;
  distanceKm: number;
  distanceSource: DistanceSource;
  /** 出勤車輛代號（舊資料可能是任意字串，故不窄化成 VehicleId）。 */
  vehicleId: string;
  /** 元/km，四捨五入到小數 4 位。 */
  variableCostPerKm: number;
  variableCostTotal: number;
  netProfit: number;
  orderCount: number;
  /** 整趟平均 元/分。 */
  cpm: number;
  breakdown: RunBreakdownItem[];
  /** 平台「預估報酬」合計（下單當下顯示的金額）；舊資料沒有此欄位。 */
  estimatedReward?: number;
  /** 依實際服務時間重算的報酬合計（每分鐘費率 × 實際分鐘）。 */
  actualReward?: number;
  /** 平台補的差額（= 最終發放 − 預估報酬，僅正值）。 */
  payoutAdjustment?: number;
  /** 使用者從平台報表登錄的實際入帳金額（手動登錄，用於核對補差）。 */
  platformPaid?: number;
  /** 本趟開始時間（epoch ms），對帳用。 */
  startedAt?: number;
  /** 本趟結束時間（epoch ms），對帳用。 */
  endedAt?: number;
  /** 小費（專法第 2 條：不計入法定報酬，僅記錄實拿）。 */
  tipAmount?: number;
  /** 活動／趟次獎金（選填，分開記錄）。 */
  bonusFee?: number;
}

/**
 * 舊版紀錄（遷移前格式）。欄位較少、且多數為選填，
 * 因此讀取端一律要容錯（`Number(x || 0)`）。
 */
export interface OldRun {
  id: string;
  time: string;
  fee: number;
  duration: number;
  orderCount: number;
  cpm: number;
  estimatedDuration?: number;
  estKm?: number;
  distanceKm?: number;
  distanceSource?: string;
  vehicleId?: string;
  variableCostPerKm?: number;
  variableCostTotal?: number;
  netProfit?: number;
  breakdown?: RunBreakdownItem[];
}

/** 每日快照（交班自動或手動建立）。 */
export interface DailySnapshot {
  id: string;
  /** 'YYYY-MM-DD'。 */
  date: string;
  orderCount: number;
  grossIncome: number;
  variableCost: number;
  netProfit: number;
  distanceKm: number;
  /** 'manual' = 手動建立，'shift_reset_auto' = 交班自動快照。 */
  source: string;
  createdAt: number;
  updatedAt: number;
}

/** 車輛設定檔（成本模型的唯一來源）。 */
export interface VehicleMaintenanceItem {
  id: string;
  name: string;
  enabled: boolean;
  /** 單次更換費用（元）。 */
  replacementCost: number;
  /** 更換週期（月）；0 代表尚未設定，不納入月均估算。 */
  intervalMonths: number;
  /** 僅供使用者自訂項目使用。 */
  custom?: boolean;
}

export interface VehicleProfile {
  id: VehicleId;
  brand: string;
  model: string;
  /** brand + model 的展示名稱。 */
  name: string;
  powerMode: PowerMode;
  /** 油價（元/L）。 */
  gasPricePerL: number;
  /** 油耗（km/L）。 */
  gasKmPerL: number;
  /** 每月固定成本（元）。 */
  monthlyFixedCost: number;
  /** 電池成本（元/km），僅 ev_metered 使用。 */
  batteryCostPerKm: number;
  /** 耗材成本（元/km），全車種共用。 */
  consumableCostPerKm: number;
  /** 定期更換耗材，用單次更換費用與週期換算月均預算。 */
  maintenanceItems?: VehicleMaintenanceItem[];
}

/** 可復原動作（取消跑單／完成本單）的快照。 */
export interface PendingUndoAction {
  type: 'cancel' | 'complete';
  /** 到期時間戳（ms）；倒數秒數 = ceil((expiresAt - now)/1000)。 */
  expiresAt: number;
  /** 建立時間戳（ms）。 */
  createdAt: number;
  /** 復原後要還原的那一單；取消整趟時為 null。 */
  order: Order | null;
  /** 該單在 orders 內的索引。 */
  orderIndex: number | null;
  /** 復原後要還原的整趟訂單快照。 */
  ordersSnapshot: Order[];
  /** 復原前的 currentLegIndex。 */
  currentLegIndexBefore: number;
  /** 復原前的 appState。 */
  appStateBefore: DeliveryAppState;
  /** 復原前的 GPS 里程（km）。 */
  distanceKmBefore?: number;
  /**
   * 復原前的趟次起算時間（ms）。
   * 只有「取消跑單」需要：取消會走 resetRunState() 把 runStartTime 歸零，
   * 若不記下來，復原後工時會從 0 重算（復原列出現但工時歸零）。
   */
  runStartTimeBefore?: number;
  /** 復原前是否已有 GPS 定位。 */
  hasGpsFixBefore?: boolean;
  /** 復原前是否已用掉「重設距離」的一次額度。 */
  distanceResetUsedBefore?: boolean;
}

/** 接單率事件（只記時間戳即可算今日與近一小時接單率）。 */
export interface OfferEvent {
  /** 事件發生時間戳（ms）。 */
  ts: number;
}

/** 訊息範本。 */
export interface MessageTemplate {
  id: string;
  icon: string;
  title: string;
  template: string;
  category: 'customer' | 'platform';
}