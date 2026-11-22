import { ACTIVE_RATE_RULES, type RateRules } from '@/features/delivery/main/lib/rate-rules';

/**
 * 由「金額」回推「預估服務分鐘」。
 *
 * 基準（使用者提供的數字）：專法地板 45 元、每分鐘 4.0833 元。
 * 45 ÷ 4.0833 = 11.02 → 11 分以內都是 45 元，所以 45 元的合理預估就是 11 分。
 * 超過地板後，平台公式是「每分鐘乘上費率」，所以分鐘 ≈ 金額 ÷ 4.0833（向上取整，
 * 寧可高估時間、不要低估：低估會讓 HUD 顯示的元/分偏高，害人接不划算的單）。
 *
 * 這條關係已用使用者提供的報酬明細（2026.10.26–11.08，237 筆）驗證：
 * 明細每一筆的「預估報酬 ÷ 4.0833」四捨五入後都剛好等於「預估時間」
 * （49.01→12、53.09→13、81.67→20、110.26→27、118.42→29…），且 45 元一律對應 11 分。
 * 所以取「四捨五入」而不是無條件進位。
 *
 * 例：45→11、60→15、110→27、163.4→40、205→50。
 */
export const estimateMinutesFromFee = (
  fee: number,
  rules: RateRules = ACTIVE_RATE_RULES,
): number => {
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  const rate = rules.legalPerMinuteRate > 0 ? rules.legalPerMinuteRate : 4.0833;
  const floorFee = rules.legalMinBasicRewardPerOrder > 0 ? rules.legalMinBasicRewardPerOrder : 45;
  const floorMinutes = Math.max(1, Math.floor(floorFee / rate));
  if (fee <= floorFee) return floorMinutes;
  // 明細驗證：四捨五入比無條件進位更貼近平台的「預估時間」。
  return Math.max(floorMinutes + 1, Math.round(fee / rate));
};

/** 一句話說明目前的自動估時基準，顯示在 UI 上讓使用者知道數字怎麼來的。 */
export const describeTimeEstimateBasis = (rules: RateRules = ACTIVE_RATE_RULES): string =>
  `${rules.legalMinBasicRewardPerOrder} 元＝${estimateMinutesFromFee(
    rules.legalMinBasicRewardPerOrder,
    rules,
  )} 分起，其後每分鐘 ${rules.legalPerMinuteRate} 元`;
