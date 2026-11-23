/**
 * 金額輸入：支援「末兩位為分」的 POS 式輸入。
 *
 * 為什麼需要：外送員在 HUD 上只有數字鍵（沒有小數點好用），
 * 平台報價常是 45.00、100.50 這種帶分的數字；打成「4500」「10050」比找小數點快。
 *
 * 規則（使用者 2026-11-23 指定「自動補零」）：
 * - 含小數點 → 照一般小數解讀（45.5 → 45.5）
 * - 不含小數點且位數 ≥ 3 → 末兩位視為「分」（4500 → 45.00、10050 → 100.50）
 * - 不含小數點且位數 ≤ 2 → 視為「元」（45 → 45.00），避免打 45 變成 0.45 元
 *
 * 這個函式是純函式，主頁、加單面板與原生 HUD 都用同一條規則（原生另有同名實作）。
 */

/** 少於這個位數時視為「元」而不是「分」。 */
export const CENTS_INPUT_MIN_DIGITS = 3;

/**
 * 把輸入字串解析成金額（元）。
 *
 * @param raw 使用者輸入的原始字串（可能含空白、逗號、貨幣符號）
 * @param centsMode 是否啟用「末兩位為分」
 */
export const parseFeeInput = (raw: string, centsMode: boolean): number => {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^\d.]/g, '');
  if (!cleaned) return 0;
  if (cleaned.includes('.')) {
    const value = Number(cleaned);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const digits = cleaned.replace(/^0+(?=\d)/, '');
  if (!digits) return 0;
  const asYuan = () => {
    const value = Number(digits);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  if (!centsMode || digits.length < CENTS_INPUT_MIN_DIGITS) return asYuan();
  return Number(digits) / 100;
};

/** 輸入時即時提示（例：= $45.00）；0 或無效時回空字串。 */
export const formatFeeInputHint = (value: number): string =>
  Number.isFinite(value) && value > 0 ? `= $${value.toFixed(2)}` : '';

/** 反過來：把金額轉成預填字串（開啟時用分為單位，例：45 → '4500'）。 */
export const feeToCentsInput = (amount: number, centsMode: boolean): string => {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return centsMode ? String(Math.round(amount * 100)) : String(amount);
};
