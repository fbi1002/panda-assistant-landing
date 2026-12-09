/**
 * 金額輸入的「邊打邊顯示」遮罩（POS 式，末兩位為分）。
 *
 * 為什麼不要「事後換算」：使用者 2026-11-23 明確要求 —— 輸入當下就要看到 45.00，
 * 而不是打完 4500 才在下面提示「= $45.00」。看得到才不會打錯。
 *
 * 輸入時不論位數，都把末兩位視為分：
 *   輸入 4    → 顯示 0.04
 *   輸入 45   → 顯示 0.45
 *   輸入 450  → 顯示 4.50
 *   輸入 12355 → 顯示 123.55
 *   輸入 10050 → 顯示 100.50
 * 也就是「畫面上永遠是 x.xx」，最後兩位就是分。
 */

/** 把使用者輸入/按鍵的字串轉成純數字（保留前導 0 的處理交給顯示）。 */
export const extractDigits = (raw: string): string => (raw ?? '').replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');

/** 數字（分）→ 顯示字串；空字串維持空。 */
export const formatCentsDigits = (digits: string): string => {
  if (!digits) return '';
  const value = Number(digits) / 100;
  return Number.isFinite(value) ? value.toFixed(2) : '';
};

/** 顯示字串 → 分（數字字串），供再次編輯時還原。 */
export const displayToDigits = (display: string): string => {
  if (!display) return '';
  if (!display.includes('.')) return extractDigits(display);
  const [whole, fraction = ''] = display.split('.');
  const cents = `${extractDigits(whole)}${fraction.replace(/[^\d]/g, '').padEnd(2, '0').slice(0, 2)}`;
  return extractDigits(cents);
};

/** 輸入事件 → 遮罩後的顯示值，末兩位固定視為分。 */
export const maskMoneyInput = (raw: string): string => {
  const text = raw ?? '';
  const digits = extractDigits(text);
  return formatCentsDigits(digits);
};