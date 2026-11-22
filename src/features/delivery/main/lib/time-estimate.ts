import { ACTIVE_RATE_RULES, type RateRules } from '@/features/delivery/main/lib/rate-rules';
import { FEE_BAND_TABLE, STORE_TIME_RATIO } from '@/features/delivery/main/lib/estimate-model';

/**
 * 由「金額」回推「預估服務分鐘」。
 *
 * 基準（使用者提供的數字）：專法地板 45 元、每分鐘 4.0833 元。
 * 45 ÷ 4.0833 = 11.02 → 11 分以內都是 45 元，所以 45 元的合理預估就是 11 分。
 * 超過地板後，平台的預估時間 ≈ 金額 ÷ 4.0833（四捨五入，不是無條件進位）。
 *
 * 這條關係已用使用者提供的報酬明細驗證（4 期、816 筆）：
 * 每一筆的「預估報酬 ÷ 4.0833」四捨五入後都等於「預估時間」
 * （49.01→12、53.09→13、81.67→20、110.26→27、118.42→29…），45 元一律對應 11 分。
 *
 * 店家係數：明細顯示同一家店的「實際 ÷ 預估」差很多
 * （e6yc 慢、q3io 快），所以有店家前綴時再乘上該係數（已貝氏收縮，見 estimate-model.ts）。
 *
 * 例：45→11、60→15、110→27；b7nx（係數 1.33）× 110 → 36 分。
 */
export const estimateMinutesFromFee = (
  fee: number,
  rules: RateRules = ACTIVE_RATE_RULES,
  storePrefix?: string | null,
): number => {
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  const rate = rules.legalPerMinuteRate > 0 ? rules.legalPerMinuteRate : 4.0833;
  const floorFee = rules.legalMinBasicRewardPerOrder > 0 ? rules.legalMinBasicRewardPerOrder : 45;
  const floorMinutes = Math.max(1, Math.floor(floorFee / rate));
  const ratio = storeTimeRatio(storePrefix);
  // 地板區間：45 元以內一律用「地板分鐘 × 店家係數」（保守，不會低估時間）。
  if (fee <= floorFee) return Math.max(1, Math.round(floorMinutes * ratio));
  const base = Math.max(floorMinutes + 1, Math.round(fee / rate));
  return Math.max(1, Math.round(base * ratio));
};

/** 取店家時間係數（沒有資料就回 1＝不修正）。 */
export const storeTimeRatio = (storePrefix?: string | null): number => {
  const key = (storePrefix ?? '').trim().toLowerCase();
  if (!key) return 1;
  const entry = STORE_TIME_RATIO[key];
  return entry ? entry.ratio : 1;
};

/**
 * 保守估時（P80）：從你自己的明細算出「八成訂單會在 X 分內完成」。
 * 用途：HUD／加單面板除了平均估時，再給一個保守值，避免接下會超時的單。
 */
/** P90：九成訂單會在 X 分內完成（用來標示超時風險）。 */
export const estimateP90Minutes = (fee: number, storePrefix?: string | null): number => {
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  const band = FEE_BAND_TABLE.find((item) => fee >= item.minFee && fee < item.maxFee)
    ?? FEE_BAND_TABLE[FEE_BAND_TABLE.length - 1];
  const base = band ? band.p90 : Math.max(11, Math.round(fee / 3.5));
  return Math.max(1, Math.round(base * storeTimeRatio(storePrefix)));
};

export const estimateP80Minutes = (fee: number, storePrefix?: string | null): number => {
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  // 依金額帶的上下界找（最後一段沒有上界）。
  const band = FEE_BAND_TABLE.find((item) => fee >= item.minFee && fee < item.maxFee)
    ?? FEE_BAND_TABLE[FEE_BAND_TABLE.length - 1];
  const base = band ? band.p80 : Math.max(11, Math.round(fee / 4.0833));
  return Math.max(1, Math.round(base * storeTimeRatio(storePrefix)));
};

/** 一句話說明目前的自動估時基準，顯示在 UI 上讓使用者知道數字怎麼來的。 */
export const describeTimeEstimateBasis = (rules: RateRules = ACTIVE_RATE_RULES): string =>
  `${rules.legalMinBasicRewardPerOrder} 元＝${estimateMinutesFromFee(
    rules.legalMinBasicRewardPerOrder,
    rules,
  )} 分起，其後每分鐘 ${rules.legalPerMinuteRate} 元`;
