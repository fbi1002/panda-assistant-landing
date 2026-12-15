import type { MessageTemplate } from '../types';

/**
 * 舊版（V1.2.1.11 之前）訊息範本的單號占位符。
 * 舊版複製邏輯（K 槽 recovered bundle `page-2a9d64d30a055711.js`）：
 *   有單號 → `template.replace('單號#...', '單號#' + 單號)`（只換第一個）
 *   沒單號 → `template.replace(/單號#\.\.\.\s*\n?/, '')`
 * 這支模組把它抽成純函式，並補上「沒有占位符就原樣複製」與「多重占位符」的情境。
 */
export const MESSAGE_PLACEHOLDER = '單號#...';

/**
 * V1.2.1.19 以前的五則預設範本（順序、圖示、標題、分類、原文都照舊）。
 * 只留作「使用者是否還沿用舊預設」的比對基準，不再當成畫面預設。
 */
export const LEGACY_DEFAULT_MESSAGE_TEMPLATES: MessageTemplate[] = [
  {
    id: '1',
    icon: 'HelpCircle',
    title: '詢問是否上樓',
    template: '單號#... 請問需要送上樓嗎?',
    category: 'customer',
  },
  {
    id: '2',
    icon: 'Rocket',
    title: '取餐完成・3分鐘抵達',
    template: `單號#...

親愛的用戶您好：

衷心感謝您選擇我們的服務！我已經順利拿到您的餐點，並會在大約三分鐘後抵達您指定的地點，請客戶提前至指定地址等候，希望這短短的等待能為您的日常帶來一點溫暖的期待。我們真心希望每一份小小的服務，都能成為您一天中的一個小確幸。

如果這次的服務讓您感受到一絲愉悅，也非常歡迎您給我們一個好評，這對我來說是莫大的鼓舞。謝謝您的理解與支持，祝您在這份小小的心意中感受到溫馨，也願您有個美好的一天！最後冀望您能給予好評，這對我來說至關重要，感謝您＾_＾`,
    category: 'customer',
  },
  {
    id: '3',
    icon: 'ClipboardList',
    title: '平台回報・客戶失聯',
    template: '單號#... 已依規定等候並多次聯繫未果, 請協助處理, 謝謝',
    category: 'platform',
  },
  {
    id: '4',
    icon: 'MapPin',
    title: '已放指定位置通知',
    template: `單號#...

親愛的用戶您好：

非常感謝您選擇我們的服務，能為您服務是我們的榮幸。我即將迅速的將您的餐點安全衛生的溫暖地送到您指定的位置，希望這不只是一份美味的餐點，也能帶給您一天中一點點溫馨的片刻。

您的每一份支持都像是一股溫暖的力量，讓我們能夠在每一份服務中傾注更多的心意，最後冀望您能給予好評，這對我來說至關重要，感謝您＾_＾`,
    category: 'customer',
  },
  {
    id: '5',
    icon: 'Bike',
    title: '送達前提醒接聽',
    template: `單號#...

您好，我是Foodpanda外送夥伴，您的餐點已送出，即將抵達您指定地點。
為確保能順利交付，請您留意App上的訊息通知，或注意接聽稍後的聯繫電話。謝謝您的配合！

如果這次的服務讓您感受到一絲愉悅，也非常歡迎您給我們一個好評，這對我們來說是莫大的鼓舞。謝謝您的理解與支持，祝您在這份小小的心意中感受到溫馨，也願您有個美好的一天！最後冀望您能給予好評，這對我來說至關重要，感謝您＾_＾`,
    category: 'customer',
  },
];

/** V1.2.1.20 起的預設範本：短句、重點就好；送達前提醒語氣加重，並新增「已經到了」。 */
export const DEFAULT_MESSAGE_TEMPLATES: MessageTemplate[] = [
  {
    id: '1',
    icon: 'HelpCircle',
    title: '詢問是否上樓',
    template: '單號#... 餐點到了，請問要送上樓嗎？要的話請先告知樓層，謝謝。',
    category: 'customer',
  },
  {
    id: '2',
    icon: 'Rocket',
    title: '取餐完成・3分鐘抵達',
    template: '單號#... 餐點已取到，約 3 分鐘到，請留意。',
    category: 'customer',
  },
  {
    id: '3',
    icon: 'ClipboardList',
    title: '平台回報・客戶失聯',
    template: '單號#... 已等候並多次聯繫未果，請協助處理，謝謝',
    category: 'platform',
  },
  {
    id: '4',
    icon: 'MapPin',
    title: '已放指定位置通知',
    template: '單號#... 餐點已放在指定位置，請盡快取用，謝謝。',
    category: 'customer',
  },
  {
    id: '5',
    icon: 'Bike',
    title: '送達前提醒・請準備取餐',
    template: '單號#... 餐點馬上到！請立刻準備取餐，並注意來電，謝謝配合！',
    category: 'customer',
  },
  {
    id: '6',
    icon: 'Bell',
    title: '已經到了・請盡快取餐',
    template: '單號#... 我已經到了，請盡快取餐，謝謝！',
    category: 'customer',
  },
];

/**
 * 使用者手機裡的範本是否仍是舊版預設（內容比對，不計標題／圖示）。
 * 只有「整組五則內文都跟舊預設一樣」才算，改過任何一句就當自訂保留。
 */
export function isLegacyDefaultTemplates(list: MessageTemplate[]): boolean {
  if (list.length !== LEGACY_DEFAULT_MESSAGE_TEMPLATES.length) return false;
  return LEGACY_DEFAULT_MESSAGE_TEMPLATES.every((legacy) => {
    const hit = list.find((item) => item.id === legacy.id);
    return !!hit && hit.template === legacy.template;
  });
}

const PLACEHOLDER_TOKEN = /單號#\.\.\.\s*\n?/g;

/**
 * 把範本原文轉成要貼出去的訊息。
 *
 * - 有單號：占位符換成 `單號#<單號>`，單號照原樣保留前導零與英數字（00123 → 單號#00123）。
 * - 沒單號：移除占位符與它後面多餘的空白／換行；行內型範本要留下後面的第一句。
 * - 範本沒有占位符：原樣回傳（自訂範本常見）。
 * - 不改寫範本原文：這裡只回傳字串，呼叫端自行寫剪貼簿。
 */
export function resolveTemplateText(template: string, orderNumber: string): string {
  const raw = typeof template === 'string' ? template : '';
  if (!raw.includes(MESSAGE_PLACEHOLDER)) return raw;

  const trimmed = (orderNumber ?? '').trim();
  if (trimmed) return raw.split(MESSAGE_PLACEHOLDER).join(`單號#${trimmed}`);

  return raw.replace(PLACEHOLDER_TOKEN, '').replace(/^[\s\u3000]+/, '');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** 舊資料的單筆範本可能是缺欄位的物件，補齊並丟掉壞資料。 */
export function normalizeTemplate(value: unknown, index: number): MessageTemplate | null {
  if (!isRecord(value)) return null;
  const title = typeof value.title === 'string' ? value.title : '';
  const template = typeof value.template === 'string' ? value.template : '';
  if (!title && !template) return null;
  const category = value.category === 'platform' ? 'platform' : 'customer';
  return {
    id: typeof value.id === 'string' && value.id ? value.id : `msg-${index}`,
    icon: typeof value.icon === 'string' && value.icon ? value.icon : 'HelpCircle',
    title: title || '未命名範本',
    template,
    category,
  };
}

/**
 * 決定這次要用的範本清單（遷移規則）：
 *   1. 目前資料已有陣列 → 沿用（含空陣列，代表使用者全部刪掉了）。
 *   2. 目前資料沒有欄位 → 用舊版備份／舊 key 的陣列。
 *   3. 都沒有 → 乾淨安裝才補五則預設。
 * 如此重開、覆蓋安裝都不會重複補預設，也不會把自訂標題改回去。
 */
export function resolveMessageTemplates(saved: unknown, legacy: unknown): MessageTemplate[] {
  const pick = (input: unknown): MessageTemplate[] | null => {
    if (!Array.isArray(input)) return null;
    return input
      .map((item, index) => normalizeTemplate(item, index))
      .filter((item): item is MessageTemplate => item !== null);
  };

  const fromSaved = pick(saved);
  if (fromSaved !== null) {
    // 還整組沿用舊版預設（沒自訂過）→ 換成新版預設；有改過任何一句就原樣保留。
    return isLegacyDefaultTemplates(fromSaved)
      ? DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item }))
      : fromSaved;
  }

  const fromLegacy = pick(legacy);
  if (fromLegacy !== null) {
    return isLegacyDefaultTemplates(fromLegacy)
      ? DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item }))
      : fromLegacy;
  }

  return DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item }));
}
