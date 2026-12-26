/**
 * 金額輸入：支援「末兩位為分」的 POS 式輸入。
 *
 * 為什麼需要：外送員在 HUD 上只有數字鍵（沒有小數點好用），
 * 平台報價常是 45.00、100.50 這種帶分的數字；打成「4500」「10050」比找小數點快。
 *
 * 先移除非數字字元，再固定將末兩位視為分（12355 → 123.55）。
 *
 * 這個函式是純函式，主頁、加單面板與原生 HUD 都用同一條規則（原生另有同名實作）。
 */

/**
 * 把輸入字串解析成金額（元）。
 *
 * @param raw 使用者輸入的原始字串（可能含空白、逗號、貨幣符號）
 */
export const parseFeeInput = (raw: string): number => {
  if (!raw) return 0;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const value = Number(digits) / 100;
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/** 輸入時即時提示（例：= $45.00）；0 或無效時回空字串。 */
export const formatFeeInputHint = (value: number): string =>
  Number.isFinite(value) && value > 0 ? `= $${value.toFixed(2)}` : '';

/** 反過來：把金額轉成輸入字串，以分為單位（例：45 → '4500'）。 */
export const feeToCentsInput = (amount: number): string => {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  // 用十進位字串進位，避免 1.005*100=100.4999… 被 Math.round 向下誤判。
  return String(Math.round(Number((amount * 100).toPrecision(15))));
};
