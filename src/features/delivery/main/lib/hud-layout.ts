/**
 * HUD 尺寸計算（純函式）：把「安全區像素 + 尺寸百分比 + 版型」換算成 overlay 的 dp 尺寸與長寬比。
 * 規則來源：V1.2.1.11 打包檔 `page-*.js` 內實際落地的 HUD 尺寸函式（逐條對齊門檻與係數），
 * 交接檔 §2.4「HUD 尺寸最大上限收斂至 112%」「滑桿 50%～112% 映射為 UI 0%～100%」，
 * 以及 03-android-hud-gps.md 對 HUD 版型穩定性的要求。
 * 兩種版型：完整 HUD（多欄位、較寬，aspect 1.32～1.95）與精簡 HUD（只有數字、固定 72dp 正圓）。
 * 純函式、無 React、不讀 DOM；呼叫端負責提供 safeWidthPx / safeHeightPx。
 */
import type { HudMode } from '@/features/delivery/main/lib/native-plugins';

/** 版型：完整 / 精簡。 */
export type HudLayoutMode = HudMode;

/** 寬度分級（依可用寬度切換係數，對應平版 / 大手機 / 一般手機）。 */
export type HudWidthCategory = 'expanded' | 'medium' | 'compact';

/** HUD 尺寸百分比下限（%）＝滑桿最左。 */
export const HUD_SIZE_PERCENT_MIN = 50;
/** HUD 尺寸百分比上限（%）＝滑桿最右（交接檔 §2.4：上限由 200% 收斂至 112%）。 */
export const HUD_SIZE_PERCENT_MAX = 112;
/** 未鎖定裝置比例時使用的預設 aspect（320 / 220）。 */
export const HUD_DEFAULT_ASPECT = 320 / 220;

/** 完整 HUD 寬度下限（dp）。 */
export const HUD_MIN_WIDTH_DP = 140;
/** 完整 HUD 高度下限（dp）。 */
export const HUD_MIN_HEIGHT_DP = 96;
/** 完整 HUD 高度上限（dp）。 */
export const HUD_MAX_HEIGHT_DP = 520;
/** 精簡 HUD 固定邊長（dp）＝正圓直徑。 */
export const HUD_SIMPLE_DIAMETER_DP = 72;

/** 計算用的安全區最小寬高（px），避免極小視窗算出 0。 */
export const HUD_MIN_SAFE_WIDTH_PX = 220;
export const HUD_MIN_SAFE_HEIGHT_PX = 260;

/** 鎖定裝置比例時的 aspect 夾擠範圍。 */
export const HUD_ASPECT_MIN = 1.32;
export const HUD_ASPECT_MAX = 1.95;
/** 鎖定裝置比例時：完整 HUD 用 ×3，精簡 HUD 用 ×2.86。 */
export const HUD_FULL_ASPECT_MULTIPLIER = 3;
export const HUD_SIMPLE_ASPECT_MULTIPLIER = 2.86;

/** 設定頁寬度 dp 的合法範圍。 */
export const HUD_WIDTH_DP_MIN = 140;
export const HUD_WIDTH_DP_MAX = 800;
/** 設定頁高度 dp 的合法範圍（與 HUD_MAX_HEIGHT_DP 一致）。 */
export const HUD_HEIGHT_DP_MIN = 96;
export const HUD_HEIGHT_DP_MAX = 520;

/** 「完整 HUD 自動精簡」的可選秒數（0 = 關閉）。 */
export const HUD_AUTO_SIMPLE_SECONDS_OPTIONS: readonly number[] = [0, 10, 20, 30];

/** 舊版 HUD 尺寸代號對應的 scale 百分比。 */
export const LEGACY_HUD_SIZE_SCALE: Record<'s' | 'm' | 'l', number> = { s: 85, m: 100, l: 125 };

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** 依可用寬度決定分級。 */
export const getHudWidthCategory = (safeWidthPx: number): HudWidthCategory => {
  if (safeWidthPx >= 840) return 'expanded';
  if (safeWidthPx >= 600) return 'medium';
  return 'compact';
};

/**
 * 最小寬度係數（佔可用寬度的比例）。
 * full：expanded .48 / medium .67 / compact .9
 * simple：expanded .54 / medium .72 / compact .94
 */
export const getHudMinWidthRatio = (mode: HudLayoutMode, safeWidthPx: number): number => {
  const category = getHudWidthCategory(safeWidthPx);
  if (mode === 'full') {
    if (category === 'expanded') return 0.48;
    if (category === 'medium') return 0.67;
    return 0.9;
  }
  if (category === 'expanded') return 0.54;
  if (category === 'medium') return 0.72;
  return 0.94;
};

/**
 * 寬度上限（dp）。超過時不再放大，避免完整 HUD 在平版上過寬。
 * full：506 / 437 / 368；simple：520 / 440 / 360
 */
export const getHudMaxWidthDp = (mode: HudLayoutMode, safeWidthPx: number): number => {
  const category = getHudWidthCategory(safeWidthPx);
  if (mode === 'full') {
    if (category === 'expanded') return 506;
    if (category === 'medium') return 437;
    return 368;
  }
  if (category === 'expanded') return 520;
  if (category === 'medium') return 440;
  return 360;
};

/**
 * 高度係數（佔可用高度的比例）。
 * full：expanded .44 / medium .5 / compact .58
 * simple：expanded .62 / medium .72 / compact .82
 */
export const getHudHeightRatio = (mode: HudLayoutMode, safeWidthPx: number): number => {
  const category = getHudWidthCategory(safeWidthPx);
  if (mode === 'full') {
    if (category === 'expanded') return 0.44;
    if (category === 'medium') return 0.5;
    return 0.58;
  }
  if (category === 'expanded') return 0.62;
  if (category === 'medium') return 0.72;
  return 0.82;
};

/**
 * 實際套用到寬度的係數（與上面「最小寬度係數」是不同表，勿混用）。
 * full：expanded .48 / medium .64 / compact .81
 * simple：expanded .46 / medium .62 / compact .82
 */
export const getHudAppliedWidthFactor = (mode: HudLayoutMode, safeWidthPx: number): number => {
  const category = getHudWidthCategory(safeWidthPx);
  if (mode === 'full') {
    if (category === 'expanded') return 0.48;
    if (category === 'medium') return 0.64;
    return 0.81;
  }
  if (category === 'expanded') return 0.46;
  if (category === 'medium') return 0.62;
  return 0.82;
};

/** HUD 尺寸計算結果。 */
export interface HudLayoutResult {
  widthDp: number;
  heightDp: number;
  /** 寬 ÷ 高。 */
  hudAspect: number;
}

/** HUD 尺寸計算輸入。 */
export interface HudLayoutInput {
  safeWidthPx: number;
  safeHeightPx: number;
  /** 尺寸百分比（50～112）；精簡版固定尺寸、此值不影響結果。 */
  sizePercent: number;
  mode: HudLayoutMode;
  /** 是否依裝置長寬比推算 aspect（false 時固定 320/220）。 */
  lockDeviceAspect: boolean;
}

/** 把尺寸百分比收斂到合法範圍。 */
export const clampHudSizePercent = (percent: number): number =>
  Math.round(clamp(Number.isFinite(percent) ? percent : 100, HUD_SIZE_PERCENT_MIN, HUD_SIZE_PERCENT_MAX));

/** 百分比 → 滑桿 UI 值（0～100）。 */
export const hudSizePercentToSliderValue = (percent: number): number =>
  Math.round(clamp(((clampHudSizePercent(percent) - HUD_SIZE_PERCENT_MIN) / 62) * 100, 0, 100));

/** 滑桿 UI 值（0～100）→ 百分比。 */
export const sliderValueToHudSizePercent = (sliderValue: number): number =>
  Math.round(HUD_SIZE_PERCENT_MIN + (clamp(Number.isFinite(sliderValue) ? sliderValue : 0, 0, 100) / 100) * 62);

/** 把「完整 HUD 自動精簡」秒數收斂為 0 / 10 / 20 / 30。 */
export const normalizeHudAutoSimpleSeconds = (value: unknown): number => {
  const numeric = Number(value);
  return numeric === 10 || numeric === 20 || numeric === 30 ? numeric : 0;
};

/** 舊版尺寸代號（s/m/l）→ scale 百分比。 */
export const resolveLegacyHudScalePercent = (size: unknown, fallback = 100): number => {
  if (size === 's') return LEGACY_HUD_SIZE_SCALE.s;
  if (size === 'l') return LEGACY_HUD_SIZE_SCALE.l;
  if (size === 'm') return LEGACY_HUD_SIZE_SCALE.m;
  return Number.isFinite(Number(size)) ? Number(size) : fallback;
};

/**
 * 精簡 HUD：固定正方形（正圓）。原始程式碼會先算候選寬高再以 72dp 下限夾擠，
 * 在現行係數下恆為 72×72，此處保留同一運算順序以維持行為一致。
 */
export const calcSimpleHudLayout = (
  safeWidthPx: number,
  safeHeightPx: number
): HudLayoutResult => {
  const width = Math.max(HUD_MIN_SAFE_WIDTH_PX, safeWidthPx);
  const height = Math.max(HUD_MIN_SAFE_HEIGHT_PX, safeHeightPx);
  const maxWidth = Math.max(
    HUD_SIMPLE_DIAMETER_DP,
    Math.min(Math.round(width * getHudMinWidthRatio('simple', width)), getHudMaxWidthDp('simple', width))
  );
  const maxHeight = Math.max(
    HUD_SIMPLE_DIAMETER_DP,
    Math.round(Math.min(HUD_MAX_HEIGHT_DP, height * getHudHeightRatio('simple', height)))
  );
  let side = clamp(HUD_SIMPLE_DIAMETER_DP, HUD_SIMPLE_DIAMETER_DP, maxWidth);
  let other = clamp(HUD_SIMPLE_DIAMETER_DP, HUD_SIMPLE_DIAMETER_DP, maxHeight);
  side = clamp(Math.round(other), HUD_SIMPLE_DIAMETER_DP, maxWidth);
  other = clamp(Math.round(side), HUD_SIMPLE_DIAMETER_DP, maxHeight);
  return { widthDp: side, heightDp: other, hudAspect: 1 };
};

/**
 * 完整 HUD：寬度依「可用寬 × 係數 × 尺寸百分比」計算，再以 aspect 回推高度，
 * 最後用回推後的高度反算寬度，確保寬高比精確。寬度夾在 140dp～上限、高度夾在 96dp～520dp。
 */
export const calcFullHudLayout = (input: HudLayoutInput): HudLayoutResult => {
  const width = Math.max(HUD_MIN_SAFE_WIDTH_PX, input.safeWidthPx);
  const height = Math.max(HUD_MIN_SAFE_HEIGHT_PX, input.safeHeightPx);
  const scale = clampHudSizePercent(input.sizePercent) / 100;
  const deviceAspect = width / height;
  const hudAspect = input.lockDeviceAspect
    ? clamp(
        deviceAspect * (input.mode === 'full' ? HUD_FULL_ASPECT_MULTIPLIER : HUD_SIMPLE_ASPECT_MULTIPLIER),
        HUD_ASPECT_MIN,
        HUD_ASPECT_MAX
      )
    : HUD_DEFAULT_ASPECT;
  const maxWidth = Math.max(
    HUD_MIN_WIDTH_DP,
    Math.min(
      Math.round(width * getHudMinWidthRatio(input.mode, width)),
      getHudMaxWidthDp(input.mode, width)
    )
  );
  const maxHeight = Math.max(
    HUD_MIN_HEIGHT_DP,
    Math.round(Math.min(HUD_MAX_HEIGHT_DP, height * getHudHeightRatio(input.mode, width)))
  );
  let widthDp = clamp(
    Math.round(width * getHudAppliedWidthFactor(input.mode, width) * scale),
    HUD_MIN_WIDTH_DP,
    maxWidth
  );
  let heightDp = clamp(Math.round(widthDp / hudAspect), HUD_MIN_HEIGHT_DP, maxHeight);
  widthDp = clamp(Math.round(heightDp * hudAspect), HUD_MIN_WIDTH_DP, maxWidth);
  return { widthDp, heightDp, hudAspect };
};

/** 依版型分派：精簡 → 固定正圓；完整 → 比例計算。 */
export const calcHudLayout = (input: HudLayoutInput): HudLayoutResult => {
  if (input.mode === 'simple') {
    return calcSimpleHudLayout(input.safeWidthPx, input.safeHeightPx);
  }
  return calcFullHudLayout(input);
};

/** 把設定頁存的寬度 dp 夾到合法範圍。 */
export const clampHudWidthDp = (value: number): number =>
  Math.round(clamp(Number.isFinite(value) ? value : 320, HUD_WIDTH_DP_MIN, HUD_WIDTH_DP_MAX));

/** 把設定頁存的高度 dp 夾到合法範圍。 */
export const clampHudHeightDp = (value: number): number =>
  Math.round(clamp(Number.isFinite(value) ? value : 220, HUD_HEIGHT_DP_MIN, HUD_HEIGHT_DP_MAX));

/** 由百分比回推寬度 dp（沿用 176 為 100% 的舊基準）。 */
export const hudWidthPercentToDp = (percent: number): number =>
  Math.round((Number.isFinite(percent) ? percent : 100) / 100 * 176);

/** 由百分比回推高度 dp（沿用 220 為 100% 的舊基準）。 */
export const hudHeightPercentToDp = (percent: number): number =>
  Math.round((Number.isFinite(percent) ? percent : 100) / 100 * 220);

/** 由寬度 dp 回推百分比（存檔用）。 */
export const hudWidthDpToPercent = (dp: number): number =>
  Math.round((Number.isFinite(dp) ? dp : 320) / 176 * 100);

/** 由高度 dp 回推百分比（存檔用）。 */
export const hudHeightDpToPercent = (dp: number): number =>
  Math.round((Number.isFinite(dp) ? dp : 220) / 220 * 100);
