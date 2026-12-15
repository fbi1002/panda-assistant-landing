import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHudActionDeduper,
  decideHudIntent,
  describeHudStatus,
  parseStartDeliveryDraft,
  parseHudAction,
  resolveEffectiveHudMode,
  shouldScheduleAutoSimplify,
} from '../features/delivery/main/hud/hud-controller';

test('parseStartDeliveryDraft restores only valid start drafts and clamps count', () => {
  assert.deepEqual(parseStartDeliveryDraft(JSON.stringify({
    kind: 'start_delivery',
    amount: '53.09',
    minutes: '14',
    minutesSource: 'manual',
    count: 8,
  })), {
    amount: '53.09',
    minutes: '14',
    minutesSource: 'manual',
    count: 3,
  });
  assert.equal(parseStartDeliveryDraft({ kind: 'add_on', amount: '45' }), null);
  assert.equal(parseStartDeliveryDraft('{invalid'), null);
});

test('parseHudAction 支援逐單金額（夾單／疊單每單不同金額）', () => {
  const action = parseHudAction('start_delivery:53.09+61.26|2');
  assert.equal(action.kind, 'start_delivery');
  assert.equal(action.count, 2);
  assert.deepEqual(action.feeTexts, ['53.09', '61.26']);

  const intent = decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false });
  assert.equal(intent.type, 'start_delivery');
  assert.deepEqual(intent.type === 'start_delivery' ? intent.fees : [], [53.09, 61.26]);

  // 單筆仍然可用
  assert.deepEqual(parseHudAction('start_delivery:45|1').feeTexts, ['45.00']);
  // 任何一段不是合法金額 → 整筆視為 unknown（不半套套用）
  assert.equal(parseHudAction('start_delivery:53.09+abc|2').kind, 'unknown');

  const addOn = parseHudAction('add_on:39+39|2');
  assert.deepEqual(addOn.feeTexts, ['39.00', '39.00']);
});

test('parseHudAction 支援接單偏移（第三段分鐘）', () => {
  // 專法服務期間從接單起算：HUD 回填「已過 2 分」→ start_delivery:105|1|2
  const action = parseHudAction('start_delivery:105|1|2');
  assert.equal(action.kind, 'start_delivery');
  assert.equal(action.count, 1);
  assert.equal(action.acceptOffsetMinutes, 2);
  assert.equal(parseHudAction('start_delivery:105|1').acceptOffsetMinutes, 0);
  assert.equal(parseHudAction('start_delivery:105|1|99').acceptOffsetMinutes, 30); // 上限 30 分
  assert.equal(parseHudAction('start_delivery:105|1|-3').acceptOffsetMinutes, 0);

  const intent = decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false });
  assert.equal(intent.type === 'start_delivery' ? intent.acceptOffsetMinutes : -1, 2);

  // add_on 不帶接單偏移
  assert.equal(parseHudAction('add_on:105|2|5').acceptOffsetMinutes, 0);
});

test('parseHudAction 標記欄位數，讓呼叫端能忽略舊版三段偏移', () => {
  // 三段舊格式的第三段常是估值、只有四段才是接單偏移；page 端據此決定要不要採用。
  assert.equal(parseHudAction('start_delivery:105|2|3').segments, 3);
  assert.equal(parseHudAction('start_delivery:105|2|0|25').segments, 4);
  assert.equal(parseHudAction('add_on:78|1').segments, 2);
});

test('parseHudAction 支援預估分鐘（第四段）：start_delivery:105|2|0|25', () => {
  // HUD 編輯器現在會送 4 段：金額｜單數｜接單偏移(固定 0)｜預估分鐘
  const action = parseHudAction('start_delivery:105|2|0|25');
  assert.equal(action.kind, 'start_delivery');
  assert.equal(action.estimatedMinutes, 25);

  const intent = decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false });
  assert.equal(intent.type === 'start_delivery' ? intent.minutes : -1, 25);

  // 舊版 2/3 段字串沒有預估分鐘 → 0（由呼叫端決定預設值，不會亂猜）
  assert.equal(parseHudAction('start_delivery:105|1').estimatedMinutes, 0);
  assert.equal(parseHudAction('start_delivery:105|1|2').estimatedMinutes, 0);

  // 邊界：上限 180 分、負數與非數字視為未填
  assert.equal(parseHudAction('start_delivery:105|1|0|999').estimatedMinutes, 180);
  assert.equal(parseHudAction('start_delivery:105|1|0|-5').estimatedMinutes, 0);
  assert.equal(parseHudAction('start_delivery:105|1|0|abc').estimatedMinutes, 0);

  // 加單現在也會帶預估分鐘（HUD 夾單填的時間要傳進主頁）
  assert.equal(parseHudAction('add_on:78|2|0|25').estimatedMinutes, 25);
  assert.equal(parseHudAction('add_on:78|2').estimatedMinutes, 0);
});

test('parseHudAction normalises fee and clamps count', () => {
  const start = parseHudAction('start_delivery:105|2');
  assert.equal(start.kind, 'start_delivery');
  assert.equal(start.feeText, '105.00');
  assert.equal(start.count, 2);

  const addOn = parseHudAction('add_on:33.5|9');
  assert.equal(addOn.kind, 'add_on');
  assert.equal(addOn.feeText, '33.50');
  assert.equal(addOn.count, 3);

  assert.equal(parseHudAction('add_on:0|1').kind, 'unknown');
  assert.equal(parseHudAction('add_on:|2').kind, 'unknown');
  assert.equal(parseHudAction('').kind, 'unknown');
  assert.equal(parseHudAction(null).kind, 'unknown');
});

test('parseHudAction recognises control actions', () => {
  assert.equal(parseHudAction('next_leg').kind, 'next_leg');
  assert.equal(parseHudAction('complete_delivery').kind, 'complete_delivery');
  assert.equal(parseHudAction('expand_full_hud').kind, 'expand_full_hud');
  assert.equal(parseHudAction('whatever').kind, 'unknown');
});

test('decideHudIntent guards start_delivery against double start', () => {
  const action = parseHudAction('start_delivery:60|1');
  const idle = decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false });
  assert.deepEqual(idle, { type: 'start_delivery', fee: 60, feeText: '60.00', count: 1, acceptOffsetMinutes: 0, minutes: 0, fees: [60] });

  const running = decideHudIntent(action, { appState: 'running', hasOrders: true, isLastLeg: false, autoSimplified: false });
  assert.equal(running.type, 'ignore');
  assert.equal(running.type === 'ignore' ? running.reason : '', 'already_running');
});

test('decideHudIntent only opens add-on while running', () => {
  const action = parseHudAction('add_on:105.00|2');
  assert.equal(decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false }).type, 'ignore');
  assert.deepEqual(decideHudIntent(action, { appState: 'running', hasOrders: true, isLastLeg: false, autoSimplified: false }), {
    type: 'open_add_on',
    feeText: '105.00',
    count: 2,
    fees: [105],
    // 舊的兩段式字串沒有預估分鐘 → 0，交由主頁決定預設。
    minutes: 0,
  });
  // 四段式（HUD 有填預估分鐘）會把 minutes 帶進主頁。
  const withMinutes = parseHudAction('add_on:105|2|0|25');
  assert.deepEqual(decideHudIntent(withMinutes, { appState: 'running', hasOrders: true, isLastLeg: false, autoSimplified: false }), {
    type: 'open_add_on',
    feeText: '105.00',
    count: 2,
    fees: [105],
    minutes: 25,
  });
});

test('decideHudIntent maps next_leg and complete_delivery to one complete', () => {
  const next = parseHudAction('next_leg');
  const complete = parseHudAction('complete_delivery');
  const running = { appState: 'running' as const, hasOrders: true, isLastLeg: false, autoSimplified: false };
  assert.equal(decideHudIntent(next, running).type, 'complete_leg');
  assert.equal(decideHudIntent(complete, running).type, 'complete_leg');

  const lastLeg = { ...running, isLastLeg: true };
  const guarded = decideHudIntent(next, lastLeg);
  assert.equal(guarded.type, 'ignore');
  assert.equal(guarded.type === 'ignore' ? guarded.reason : '', 'last_leg_use_complete');
});

test('decideHudIntent 讓精簡泡泡一律可展開（手動與自動精簡一致）', () => {
  const action = parseHudAction('expand_full_hud');
  // 手動精簡：以前會 ignore（點一下跳回主程式），現在一律展開
  assert.equal(decideHudIntent(action, { appState: 'running', hasOrders: true, isLastLeg: false, autoSimplified: false }).type, 'expand_full');
  assert.equal(decideHudIntent(action, { appState: 'running', hasOrders: true, isLastLeg: false, autoSimplified: true }).type, 'expand_full');
  // 待機時也一樣
  assert.equal(decideHudIntent(action, { appState: 'idle', hasOrders: false, isLastLeg: false, autoSimplified: false }).type, 'expand_full');
});

test('deduper drops retries inside the window and accepts after it', () => {
  const deduper = createHudActionDeduper(3000);
  assert.equal(deduper.accept('next_leg', 1000), true);
  assert.equal(deduper.accept('next_leg', 2000), false);
  // Exactly at the window edge (1000 + 3000) still counts as a retry; the next ms is a new action.
  assert.equal(deduper.accept('next_leg', 4000), false);
  assert.equal(deduper.accept('next_leg', 4001), true);
  assert.equal(deduper.acceptedCount(), 2);
  assert.equal(deduper.droppedCount(), 2);
  deduper.reset();
  assert.equal(deduper.acceptedCount(), 0);
});

test('deduper keeps native IDs independent from the legacy time window', () => {
  const deduper = createHudActionDeduper();
  /*
   * 2026-11-22 語意變更：actionId 不再讓去重繞過時間窗。
   * 原生每次按鍵都給新 UUID，只靠 id 會讓「連點兩下下一站」真的連跳兩站（實機 bug）。
   * 現在：同內容在時間窗內一律擋；同一個 id 重送也擋；超過時間窗才放行。
   */
  assert.equal(deduper.accept('next_leg', 1000, 'first'), true);
  assert.equal(deduper.accept('next_leg', 1300, 'second'), false);
  assert.equal(deduper.accept('next_leg', 5000, 'third'), true);
  assert.equal(deduper.accept('next_leg', 5100, 'third'), false);
});

test('resolveEffectiveHudMode：精簡版才是圓球；完整版就算自動精簡也不切圓球', () => {
  assert.equal(resolveEffectiveHudMode({ mode: 'simple', autoSimplified: false }), 'simple');
  assert.equal(resolveEffectiveHudMode({ mode: 'simple', autoSimplified: true }), 'simple');
  assert.equal(resolveEffectiveHudMode({ mode: 'full', autoSimplified: true }), 'full');
  assert.equal(resolveEffectiveHudMode({ mode: 'full', autoSimplified: false }), 'full');
});

test('shouldScheduleAutoSimplify requires full mode, seconds and background', () => {
  const base = { hudEnabled: true, mode: 'full' as const, autoSimplifySeconds: 20, isBackground: true };
  assert.equal(shouldScheduleAutoSimplify(base), true);
  assert.equal(shouldScheduleAutoSimplify({ ...base, autoSimplifySeconds: 0 }), false);
  assert.equal(shouldScheduleAutoSimplify({ ...base, mode: 'simple' }), false);
  assert.equal(shouldScheduleAutoSimplify({ ...base, isBackground: false }), false);
  assert.equal(shouldScheduleAutoSimplify({ ...base, hudEnabled: false }), false);
});

test('describeHudStatus renders a compact diagnostic line', () => {
  const line = describeHudStatus({
    native: true,
    enabled: true,
    mode: 'simple',
    autoSimplified: true,
    accepted: 2,
    dropped: 1,
    lastRaw: 'next_leg',
    lastIntent: 'complete_leg',
  });
  assert.match(line, /native/);
  assert.match(line, /mode:simple/);
  assert.match(line, /dup:1/);
  assert.match(line, /last:next_leg/);
});