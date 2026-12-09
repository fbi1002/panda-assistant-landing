/**
 * 車輛 / 動力模式 / 成本模型與通用格式化的設定層工具。
 * 規則來源：產品說明書 v1.2.1.11 §9.2（車輛設定：動力模式、每月固定成本、油價油耗、每公里耗材）
 * 與交接檔 §2.4；預設值、每公里成本公式、時長文字格式皆逐條對齊 V1.2.1.11 打包檔
 * `page-*.js` 中實際落地的設定函式（gas/ev_flat/ev_metered 三種模型）。
 * 說明書未載明的細節（例如每月固定成本預設 0 / 499 / 319）取自原始程式碼，屬既有行為。
 * 本模組純函式、無 React、無 I/O。
 */
import type { PowerMode, VehicleId, VehicleMaintenanceItem, VehicleProfile } from '@/features/delivery/main/types';
import { VEHICLE_IDS } from '@/features/delivery/main/types';

/** 動力模式的中文標籤（key 必須是 PowerMode，元件直接以索引取值）。 */
export const POWER_MODE_LABEL: Record<PowerMode, string> = {
  gas: '油車',
  ev_flat: '電車月租方案',
  ev_metered: '電車按量計費',
};

/** 設定頁下拉選單用的順序化選項。 */
export const POWER_MODE_OPTIONS: ReadonlyArray<{ value: PowerMode; label: string }> = [
  { value: 'gas', label: POWER_MODE_LABEL.gas },
  { value: 'ev_flat', label: POWER_MODE_LABEL.ev_flat },
  { value: 'ev_metered', label: POWER_MODE_LABEL.ev_metered },
];

/** 只保留成本模型需要的欄位。 */
export type PowerModeCostDefaults = Pick<
  VehicleProfile,
  'gasPricePerL' | 'gasKmPerL' | 'monthlyFixedCost' | 'batteryCostPerKm' | 'consumableCostPerKm'
>;

/**
 * 各動力模式的預設成本模型：
 * - gas（油車）：油價 30 元/L、油耗 35 km/L、每月固定成本 0、耗材 1.5 元/km
 * - ev_flat（月租）：月費獨立設定，預設耗材 0.6 元/km
 * - ev_metered（按量計費）：每月固定 319、電池 1.5 + 耗材 0.6 元/km
 */
export const getPowerModeCostDefaults = (powerMode: PowerMode): PowerModeCostDefaults => {
  if (powerMode === 'gas') {
    return {
      gasPricePerL: 30,
      gasKmPerL: 35,
      monthlyFixedCost: 0,
      batteryCostPerKm: 0,
      consumableCostPerKm: 1.5,
    };

  }
  if (powerMode === 'ev_flat') {
    return {
      gasPricePerL: 30,
      gasKmPerL: 35,
      monthlyFixedCost: 499,
      batteryCostPerKm: 0,
      consumableCostPerKm: 0.6,
    };
  }
  return {
    gasPricePerL: 30,
    gasKmPerL: 35,
    monthlyFixedCost: 319,
    batteryCostPerKm: 1.5,
    consumableCostPerKm: 0.6,
  };
};

const GAS_MAINTENANCE_ITEMS: readonly VehicleMaintenanceItem[] = [
  { id: 'engine-oil', name: '引擎機油', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'gear-oil', name: '齒輪油', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'air-filter', name: '空氣濾芯', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'spark-plug', name: '火星塞', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'drive-belt-rollers', name: '傳動皮帶／普利珠', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'tires', name: '輪胎', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'brake-pads', name: '煞車皮', enabled: false, replacementCost: 0, intervalMonths: 0 },
];

const EV_MAINTENANCE_ITEMS: readonly VehicleMaintenanceItem[] = [
  { id: 'tires', name: '輪胎', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'brake-pads', name: '煞車皮', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'brake-disc', name: '煞車碟盤', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'drive-belt', name: '傳動皮帶（適用車款）', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: 'reduction-gear-oil', name: '齒輪／減速箱油（適用車款）', enabled: false, replacementCost: 0, intervalMonths: 0 },
  { id: '12v-battery', name: '12V 電瓶', enabled: false, replacementCost: 0, intervalMonths: 0 },
];

export const getVehicleMaintenanceItemDefaults = (
  powerMode: PowerMode
): VehicleMaintenanceItem[] =>
  (powerMode === 'gas' ? GAS_MAINTENANCE_ITEMS : EV_MAINTENANCE_ITEMS).map((item) => ({ ...item }));

export const calcVehicleMonthlyConsumablesCost = (vehicle?: VehicleProfile | null): number =>
  (vehicle?.maintenanceItems ?? []).reduce((total, item) => {
    const cost = Number(item.replacementCost);
    const interval = Number(item.intervalMonths);
    const enabled = item.enabled ?? (item.custom === true || cost > 0 || interval > 0);
    if (!enabled) return total;
    return Number.isFinite(cost) && cost > 0 && Number.isFinite(interval) && interval > 0
      ? total + cost / interval
      : total;
  }, 0);

const normalizeVehicleMaintenanceItems = (
  value: unknown,
  powerMode: PowerMode
): VehicleMaintenanceItem[] => {
  const defaults = getVehicleMaintenanceItemDefaults(powerMode);
  if (!Array.isArray(value)) return defaults;

  const savedItems = value.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === 'object'
  );
  const normalizeItem = (item: Record<string, unknown>): VehicleMaintenanceItem | null => {
    if (typeof item.id !== 'string' || typeof item.name !== 'string' || !item.name.trim()) return null;
    const cost = Number(item.replacementCost);
    const interval = Number(item.intervalMonths);
    return {
      id: item.id,
      name: item.name.trim(),
      enabled: typeof item.enabled === 'boolean'
        ? item.enabled
        : item.custom === true || (Number.isFinite(cost) && cost > 0) || (Number.isFinite(interval) && interval > 0),
      replacementCost: Number.isFinite(cost) ? Math.max(0, cost) : 0,
      intervalMonths: Number.isFinite(interval) ? Math.max(0, interval) : 0,
      ...(item.custom === true ? { custom: true } : {}),
    };
  };
  const normalizedById = new Map(
    savedItems.map(normalizeItem).filter((item): item is VehicleMaintenanceItem => item !== null)
      .map((item) => [item.id, item] as const)
  );
  const defaultIds = new Set(defaults.map((item) => item.id));
  return [
    ...defaults.map((item) => ({ ...item, ...normalizedById.get(item.id) })),
    ...Array.from(normalizedById.values()).filter((item) => item.custom && !defaultIds.has(item.id)),
  ];
};

/** 車輛是否為合法的 VehicleId。 */
export const isVehicleId = (value: unknown): value is VehicleId =>
  typeof value === 'string' && value.trim().length > 0;

/** 把任意輸入正規化成 VehicleId（不合法時退回主車）。 */
export const normalizeVehicleId = (value: unknown): VehicleId =>
  isVehicleId(value) ? value.trim() : VEHICLE_IDS[0];

/** 把動力模式正規化（不合法時退回 'gas'，與原始程式碼一致）。 */
export const normalizePowerMode = (value: unknown): PowerMode =>
  value === 'gas' || value === 'ev_flat' || value === 'ev_metered' ? value : 'gas';

/** 品牌 + 型號組成展示名稱。 */
export const joinVehicleName = (brand?: string | null, model?: string | null): string => {
  const safeBrand = (brand ?? '').trim();
  const safeModel = (model ?? '').trim();
  return `${safeBrand} ${safeModel}`.trim();
};

/** 把展示名稱拆成品牌與型號（以第一個空白為界）。 */
export const splitVehicleName = (name?: string | null): { brand: string; model: string } => {
  const normalized = (name ?? '').trim().replace(/\s+/g, ' ');
  if (!normalized) return { brand: '', model: '' };
  const separator = normalized.indexOf(' ');
  if (separator < 0) return { brand: normalized, model: '' };
  return {
    brand: normalized.slice(0, separator).trim(),
    model: normalized.slice(separator + 1).trim(),
  };
};

/**
 * 車輛顯示名稱：品牌+型號優先，其次 name，最後 '未設定'。
 * 允許傳 null / undefined，讓元件可以直接 `getVehicleDisplayName(map.get(id))`。
 */
export const getVehicleDisplayName = (vehicle?: VehicleProfile | null): string => {
  if (!vehicle) return '未設定';
  const joined = joinVehicleName(vehicle.brand, vehicle.model);
  if (joined) return joined;
  if (typeof vehicle.name === 'string' && vehicle.name.trim()) return vehicle.name.trim();
  return '未設定';
};

/**
 * 建立車輛設定檔；未指定的成本欄位自動套用該動力模式的預設值。
 * 注意參數順序是 (id, powerMode, brand, model)，與已還原元件的呼叫方式一致。
 */
export const createDefaultVehicle = (
  id: VehicleId,
  powerMode: PowerMode,
  brand: string,
  model: string
): VehicleProfile => ({
  id,
  brand,
  model,
  name: joinVehicleName(brand, model),
  powerMode,
  ...getPowerModeCostDefaults(powerMode),
  maintenanceItems: getVehicleMaintenanceItemDefaults(powerMode),
});

const GP125_PRESET = createDefaultVehicle('vehicle1', 'gas', '光陽', 'GP 125');
const VIVA_PRESET = createDefaultVehicle('vehicle2', 'ev_metered', 'Gogoro', 'VIVA');
const IONEX_MIG9_PRESET: VehicleProfile = {
  ...createDefaultVehicle('ionex-mig9', 'ev_flat', 'Ionex', 'MIG9'),
  monthlyFixedCost: 498,
};

/** 新安裝預設 GP 125，並保留 MIG9 作為可選車輛。 */
export const resolveVehicleSelection = (
  storedVehicles?: VehicleProfile[],
  activeVehicleId?: VehicleId,
  hasActiveRun = false
): { vehicles: VehicleProfile[]; activeVehicleId: VehicleId } => {
  const existing = storedVehicles?.filter((vehicle) => vehicle && isVehicleId(vehicle.id)) ?? [];
  if (!existing.length) {
    return {
      vehicles: [GP125_PRESET, IONEX_MIG9_PRESET, VIVA_PRESET],
      activeVehicleId: GP125_PRESET.id,
    };
  }

  const vehicles = [...existing];
  if (!vehicles.some(({ id }) => id === GP125_PRESET.id)) {
    vehicles.unshift(GP125_PRESET);
  }
  const hasIonex = existing.some(({ id }) => id === IONEX_MIG9_PRESET.id);
  const selected = existing.find(({ id }) => id === activeVehicleId) ?? existing[0];
  if (!hasIonex) {
    vehicles.push(IONEX_MIG9_PRESET);
  }
  const wasPreviousDefault = selected.id === IONEX_MIG9_PRESET.id
    && (Object.keys(IONEX_MIG9_PRESET) as (keyof VehicleProfile)[])
      .every((key) => selected[key] === IONEX_MIG9_PRESET[key]);
  return {
    vehicles,
    activeVehicleId: !hasActiveRun && wasPreviousDefault ? GP125_PRESET.id : selected.id,
  };
};

/**
 * 每公里變動成本（元/km）：
 * - gas：油價 ÷ 油耗 + 耗材
 * - ev_flat：只計耗材，月租和可能的超額費用另列
 * - ev_metered：電池 + 耗材
 * 皆以 max(0, …) 收斂，油耗 ≤ 0 時只計耗材。
 */
export const calcVehicleVariableCostPerKm = (vehicle?: VehicleProfile | null): number => {
  if (!vehicle) return 0;
  if (vehicle.powerMode === 'gas') {
    const perKmFuel =
      vehicle.gasKmPerL > 0 ? vehicle.gasPricePerL / vehicle.gasKmPerL : 0;
    return Math.max(0, perKmFuel + vehicle.consumableCostPerKm);
  }
  if (vehicle.powerMode === 'ev_flat') {
    return Math.max(0, vehicle.consumableCostPerKm);
  }
  return Math.max(0, vehicle.batteryCostPerKm + vehicle.consumableCostPerKm);
};

/**
 * 時長文字：
 * - 0 或負數 → '0分'
 * - 有小時 → 'X小時Y分'
 * - 只有分鐘 → 有秒數時 'X分Y秒'，否則 'X分'
 * - 只有秒數 → 'X秒'
 */
export const formatDurationText = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0分';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}小時${minutes}分`;
  if (minutes > 0) return secs > 0 ? `${minutes}分${secs}秒` : `${minutes}分`;
  return `${secs}秒`;
};

/** 由 'YYYY-MM-DD'（或任何 ISO 字串）取月份 key 'YYYY-MM'；長度不足回空字串。 */
export const toMonthKeyFromDateKey = (dateKey?: string | null): string => {
  if (!dateKey || typeof dateKey !== 'string') return '';
  if (dateKey.length < 7) return '';
  return dateKey.slice(0, 7);
};

/** 由 Date 取月份 key 'YYYY-MM'。 */
export const toMonthKeyFromDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** 由 Date 取當日 key 'YYYY-MM-DD'（每日快照用）。 */
export const toDateKeyFromDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;

/**
 * 把（可能來自舊版或損壞存檔的）車輛物件補齊成完整 VehicleProfile。
 * 用途：載入 settings 時的容錯正規化，確保成本欄位都是有限數字。
 */
export const normalizeVehicleProfile = (
  raw: unknown,
  index: number
): VehicleProfile => {
  const fallbackId = VEHICLE_IDS[index] ?? `vehicle-import-${index + 1}`;
  if (!raw || typeof raw !== 'object') {
    return createDefaultVehicle(fallbackId, 'gas', '', '');
  }
  const source = raw as Record<string, unknown>;
  const powerMode = normalizePowerMode(source.powerMode);
  const defaults = getPowerModeCostDefaults(powerMode);
  const toNumber = (value: unknown, fallback: number): number => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
  };
  const brand = typeof source.brand === 'string' ? source.brand : '';
  const model = typeof source.model === 'string' ? source.model : '';
  const name =
    typeof source.name === 'string' && source.name.trim()
      ? source.name.trim()
      : joinVehicleName(brand, model);
  return {
    id: isVehicleId(source.id) ? normalizeVehicleId(source.id) : fallbackId,
    brand,
    model,
    name,
    powerMode,
    gasPricePerL: toNumber(source.gasPricePerL, defaults.gasPricePerL),
    gasKmPerL: toNumber(source.gasKmPerL, defaults.gasKmPerL),
    monthlyFixedCost: toNumber(source.monthlyFixedCost, defaults.monthlyFixedCost),
    batteryCostPerKm: toNumber(source.batteryCostPerKm, defaults.batteryCostPerKm),
    consumableCostPerKm: toNumber(source.consumableCostPerKm, defaults.consumableCostPerKm),
    maintenanceItems: normalizeVehicleMaintenanceItems(source.maintenanceItems, powerMode),
  };
};

/**
 * 介面與字體縮放級距（%）。
 * 套用在 `<html>` 的 font-size：Tailwind 的字級、內距與高度都以 rem 為單位，
 * 所以字體、間距與按鈕高度會一起縮放，不會出現「字變大但按鈕沒變」的破版。
 */
export const UI_SCALE_OPTIONS = [85, 100, 115, 130] as const;

export type UIScalePercent = (typeof UI_SCALE_OPTIONS)[number];

/** 把任意輸入收斂到合理縮放範圍（80–140%）。 */
export const clampUIScalePercent = (value: unknown): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 100;
  return Math.min(140, Math.max(80, Math.round(numeric)));
};