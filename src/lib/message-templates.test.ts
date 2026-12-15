/**
 * 訊息範本：複製文字規則 + 舊資料遷移。
 *
 * 這些行為是舊版（V1.2.1.11 之前）訊息頁的使用者習慣，改成新版時不能變：
 *   有單號 → 「單號#00123」；沒單號 → 移除占位符但不能吃掉後面那句話；
 *   沒有占位符的自訂範本 → 原樣複製。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MESSAGE_TEMPLATES,
  LEGACY_DEFAULT_MESSAGE_TEMPLATES,
  isLegacyDefaultTemplates,
  normalizeTemplate,
  resolveMessageTemplates,
  resolveTemplateText,
} from '../features/delivery/main/lib/message-templates';
import type { MessageTemplate } from '../features/delivery/main/types';

const inlineTemplate = '單號#... 請問需要送上樓嗎?';
const multilineTemplate = '單號#...\n\n親愛的用戶您好：\n\n感謝您。';

test('有單號：占位符換成單號，前導零與英數字照原樣保留', () => {
  assert.equal(resolveTemplateText(inlineTemplate, '00123'), '單號#00123 請問需要送上樓嗎?');
  assert.equal(resolveTemplateText(inlineTemplate, 'A-77b'), '單號#A-77b 請問需要送上樓嗎?');
  assert.equal(resolveTemplateText(multilineTemplate, '00123').split('\n')[0], '單號#00123');
});

test('留白：移除占位符，行內範本要保留後面的第一句', () => {
  assert.equal(resolveTemplateText(inlineTemplate, ''), '請問需要送上樓嗎?');
  assert.equal(resolveTemplateText(inlineTemplate, '   '), '請問需要送上樓嗎?');
});

test('留白＋多段：不留開頭空行', () => {
  const result = resolveTemplateText(multilineTemplate, '');
  assert.ok(result.startsWith('親愛的用戶您好：'), `實際開頭：${JSON.stringify(result.slice(0, 12))}`);
  assert.ok(!result.startsWith('\n'), '不應留下開頭換行');
  assert.equal(result, '親愛的用戶您好：\n\n感謝您。');
});

test('沒有占位符的自訂範本：原樣複製，輸入單號也不改寫', () => {
  const custom = '大哥您的餐點放在管理室，謝謝';
  assert.equal(resolveTemplateText(custom, ''), custom);
  assert.equal(resolveTemplateText(custom, '00123'), custom);
});

test('多個占位符：有單號時全部代入，留白時全部移除', () => {
  const twice = '單號#... 第一段\n單號#... 第二段';
  assert.equal(resolveTemplateText(twice, '00123'), '單號#00123 第一段\n單號#00123 第二段');
  assert.equal(resolveTemplateText(twice, ''), '第一段\n第二段');
});

test('舊 APK 五則預設範本：原文、分類、順序（僅作遷移比對基準）', () => {
  assert.equal(LEGACY_DEFAULT_MESSAGE_TEMPLATES.length, 5);
  assert.deepEqual(
    LEGACY_DEFAULT_MESSAGE_TEMPLATES.map((item) => [item.id, item.icon, item.title, item.category]),
    [
      ['1', 'HelpCircle', '詢問是否上樓', 'customer'],
      ['2', 'Rocket', '取餐完成・3分鐘抵達', 'customer'],
      ['3', 'ClipboardList', '平台回報・客戶失聯', 'platform'],
      ['4', 'MapPin', '已放指定位置通知', 'customer'],
      ['5', 'Bike', '送達前提醒接聽', 'customer'],
    ]
  );
  assert.equal(LEGACY_DEFAULT_MESSAGE_TEMPLATES[0].template, '單號#... 請問需要送上樓嗎?');
  assert.equal(
    LEGACY_DEFAULT_MESSAGE_TEMPLATES[2].template,
    '單號#... 已依規定等候並多次聯繫未果, 請協助處理, 謝謝'
  );
});

test('新版六則預設範本：短句、口氣和緩、占位符都在、第 6 則是「已經到了」', () => {
  assert.equal(DEFAULT_MESSAGE_TEMPLATES.length, 6);
  assert.deepEqual(
    DEFAULT_MESSAGE_TEMPLATES.map((item) => [item.id, item.icon, item.title, item.category]),
    [
      ['1', 'HelpCircle', '詢問是否上樓', 'customer'],
      ['2', 'Rocket', '取餐完成・3分鐘抵達', 'customer'],
      ['3', 'ClipboardList', '平台回報・客戶失聯', 'platform'],
      ['4', 'MapPin', '已放指定位置通知', 'customer'],
      ['5', 'Bike', '送達前提醒・請準備取餐', 'customer'],
      ['6', 'Bell', '已經到了・請盡快取餐', 'customer'],
    ]
  );
  for (const item of DEFAULT_MESSAGE_TEMPLATES) {
    assert.ok(item.template.startsWith('單號#... '), `第 ${item.id} 則缺占位符`);
  }
  const byId = (id: string) => DEFAULT_MESSAGE_TEMPLATES.find((i) => i.id === id)!.template;

  // 短句：每則拿掉占位符後不超過 32 個字（舊版第 5 則超過 100 字）
  for (const item of DEFAULT_MESSAGE_TEMPLATES) {
    const body = item.template.replace('單號#... ', '');
    assert.ok(body.length <= 32, `第 ${item.id} 則太長（${body.length} 字）：${body}`);
  }
  // 全體口氣和緩：不用驚嘆號、不用命令式「立刻／馬上」，並保留禮貌結尾
  for (const item of DEFAULT_MESSAGE_TEMPLATES) {
    assert.ok(!item.template.includes('！'), `第 ${item.id} 則不可用驚嘆號：${item.template}`);
    assert.ok(!/立刻|馬上/.test(item.template), `第 ${item.id} 則不可命令式：${item.template}`);
  }
  for (const id of ['1', '3', '4', '5', '6']) {
    assert.ok(/謝謝|協助/.test(byId(id)), `第 ${id} 則缺少禮貌結尾：${byId(id)}`);
  }
  // 第 5 則仍是送達前提醒（請對方準備取餐、留意來電）
  assert.ok(byId('5').includes('準備'));
  assert.ok(byId('5').includes('來電'));
  // 第 6 則：已經到了
  assert.ok(byId('6').includes('我已經到了'));
  assert.ok(byId('6').includes('取餐'));
  // 1~5 都不能跟舊版一樣（舊版有長篇贅字）
  for (const id of ['1', '2', '3', '4', '5']) {
    assert.notEqual(byId(id), LEGACY_DEFAULT_MESSAGE_TEMPLATES.find((i) => i.id === id)!.template);
  }
  assert.ok(!byId('5').includes('莫大的鼓舞'));
});

test('遷移：手機裡還是舊版五則預設 → 自動換成新版六則', () => {
  const upgraded = resolveMessageTemplates(LEGACY_DEFAULT_MESSAGE_TEMPLATES, undefined);
  assert.equal(upgraded.length, 6);
  assert.equal(upgraded[0].template, DEFAULT_MESSAGE_TEMPLATES[0].template);
  assert.equal(upgraded[5].title, '已經到了・請盡快取餐');
  assert.notEqual(upgraded[1].template, LEGACY_DEFAULT_MESSAGE_TEMPLATES[1].template);
  // 結果不是共用常數
  upgraded[0].title = '改';
  assert.equal(DEFAULT_MESSAGE_TEMPLATES[0].title, '詢問是否上樓');
});

test('遷移：舊版預設放在 legacy 來源也一樣會換新', () => {
  const upgraded = resolveMessageTemplates(undefined, LEGACY_DEFAULT_MESSAGE_TEMPLATES);
  assert.equal(upgraded[1].template, DEFAULT_MESSAGE_TEMPLATES[1].template);
});

test('遷移：使用者改過任一句（自訂）→ 不覆蓋', () => {
  const edited = LEGACY_DEFAULT_MESSAGE_TEMPLATES.map((item) => ({ ...item }));
  edited[1].template = '我的短版：到了';
  const kept = resolveMessageTemplates(edited, undefined);
  assert.equal(kept[1].template, '我的短版：到了');
  assert.equal(isLegacyDefaultTemplates(edited), false);
  // 刪掉一則也不算整組沿用
  const trimmed = LEGACY_DEFAULT_MESSAGE_TEMPLATES.slice(0, 4);
  assert.equal(isLegacyDefaultTemplates(trimmed), false);
  assert.equal(resolveMessageTemplates(trimmed, undefined).length, 4);
});

test('遷移：目前資料有陣列就沿用（含空陣列，不補預設）', () => {
  const saved: MessageTemplate[] = [
    { id: 'msg-1', icon: 'HelpCircle', title: '我的自訂', template: '單號#... 到了', category: 'customer' },
  ];
  assert.deepEqual(resolveMessageTemplates(saved, DEFAULT_MESSAGE_TEMPLATES), saved);
  assert.deepEqual(resolveMessageTemplates([], DEFAULT_MESSAGE_TEMPLATES), []);
});

test('遷移：目前資料沒有欄位就用舊版資料，順序與 ID 不變', () => {
  const legacy: MessageTemplate[] = [
    { id: '9', icon: 'Bike', title: '舊範本', template: '單號#... 舊', category: 'platform' },
    { id: '8', icon: 'MapPin', title: '舊範本2', template: '單號#... 舊2', category: 'customer' },
  ];
  assert.deepEqual(resolveMessageTemplates(undefined, legacy), legacy);
  assert.deepEqual(resolveMessageTemplates(null, legacy), legacy);
});

test('遷移：都沒有舊資料才補新版預設，且每次都是新物件（不會污染常數）', () => {
  const first = resolveMessageTemplates(undefined, undefined);
  assert.equal(first.length, 6);
  first[0].title = '被改掉';
  assert.equal(DEFAULT_MESSAGE_TEMPLATES[0].title, '詢問是否上樓');
  const second = resolveMessageTemplates(undefined, null);
  assert.equal(second[0].title, '詢問是否上樓');
});

test('遷移：舊資料缺欄位或壞資料會被補齊／丟掉', () => {
  const messy = [
    { id: '7', title: '缺 icon 與分類', template: '單號#... x' },
    { title: '沒有 template', template: '' },
    'not-an-object',
    { id: '8', icon: 'Rocket', title: '正常', template: '單號#... y', category: 'platform' },
  ];
  const result = resolveMessageTemplates(messy, undefined);
  assert.equal(result.length, 3);
  assert.equal(result[0].icon, 'HelpCircle');
  assert.equal(result[0].category, 'customer');
  assert.equal(result[0].id, '7');
  assert.equal(result[2].category, 'platform');
});

test('normalizeTemplate：沒有 id 時用索引補，空物件回 null', () => {
  const normalized = normalizeTemplate({ title: '無 id', template: 'x' }, 4);
  assert.equal(normalized?.id, 'msg-4');
  assert.equal(normalizeTemplate({}, 0), null);
  assert.equal(normalizeTemplate(null, 0), null);
});
