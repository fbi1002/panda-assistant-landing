import type { Order } from '../types';
import { minimumBasicRewardForOrder, roundServiceMinutes, type RateRules } from './rate-rules';

/** 秒 → mm:ss（超過 1 小時顯示 h:mm:ss）。 */
export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export type OrderCardStatus = '配送中' | '待送' | '已完成';

export interface OrderCardView {
  status: OrderCardStatus;
  /** 時間主標：已服務 18:00 / 實際 24:00 / 已接單 02:10。 */
  timeLabel: string;
  /** 逐單預估（沒有就標未提供）。 */
  estimateLabel: string;
  /**
   * 預估金額：有逐單報價用報價（source='quote'）；
   * 只有預估時間時，用平台公式由預估分鐘回推（source='estimate'）。
   */
  estimatedAmount: number | null;
  estimatedSource: 'quote' | 'estimate' | 'none';
  estimatedLabel: string;
  /** 服務分鐘（專法第 3 條：未滿 30 秒不計、滿 30 秒進 1 分）。 */
  actualMinutes: number | null;
  /** 實際算式金額：max(45, 4.0833 × 服務分鐘)，進位到 0.1。 */
  actualAmount: number | null;
  /** 算式原文，例如「4.0833 × 18 分 = 73.50 → $73.50」或「45 元地板」。 */
  actualFormula: string;
  /** 實際金額（＝隨服務時間增加的那個數字），沒有服務時間就是「待補」。 */
  actualLabel: string;
  /** 實際金額的說明：從 45 元起、隨服務時間往上加。 */
  actualCaption: string;
  /** 實際金額已經超過預估時，提醒實領會取實際（含差額）。 */
  bonusNote: string | null;
  /** 平台結算：max(預估, 實際)；兩邊都沒有就 null。 */
  payoutAmount: number | null;
  payoutLabel: string;
  /** 這筆的金額是不是平均分攤出來的（只輸入整批總額時）。 */
  feeIsSplit: boolean;
  elapsedSeconds: number;
  /** 對外顯示的主金額（＝平台結算金額，沒有就待補）。 */
  feeLabel: string;
  /** 舊欄位：本單試算（＝實際算式金額），保留給既有畫面。 */
  trialLabel: string | null;
}

export interface DescribeOrderCardInput {
  order: Pick<Order, 'fee' | 'estTime' | 'status' | 'startTime' | 'acceptedAt' | 'actualDuration'>;
  /** 現在時間（ms）。 */
  now: number;
  /** 這一筆是不是目前配送中的那一單。 */
  isActive: boolean;
  rules: RateRules;
  /** 整批只輸入一個總額、逐單金額是分攤出來的。 */
  feeIsSplit?: boolean;
}

const money = (value: number) => `$${value.toFixed(2)}`;

/**
 * 佇列／主畫面／HUB 共用的逐單計算（2026-11-16 使用者要求：
 * 預估金額與實際算式分開，而且每一筆都用完整算法各算一次）。
 *
 * - 預估金額：有逐單報價就用報價；只有預估時間時，用平台公式 max(45, 4.0833×預估分) 回推。
 * - 實際算式：用這一筆自己的服務秒數 → 30 秒規則換分鐘 → max(45, 4.0833×分鐘) 進位 0.1。
 * - 平台結算：max(預估, 實際)；跑得短不扣、跑得久補差（對照 foodpanda 明細 666 筆）。
 */
export function describeOrderCard({ order, now, isActive, rules, feeIsSplit = false }: DescribeOrderCardInput): OrderCardView {
  const completed = order.status === 'completed';
  const status: OrderCardStatus = completed ? '已完成' : isActive ? '配送中' : '待送';

  let elapsedSeconds = 0;
  let hasServiceTime = false;
  let timeLabel = '待補';
  if (completed) {
    elapsedSeconds = Math.max(0, order.actualDuration || 0);
    hasServiceTime = elapsedSeconds > 0 || Boolean(order.acceptedAt || order.startTime);
    timeLabel = `實際 ${formatDuration(elapsedSeconds)}`;
  } else if (isActive) {
    const startedAt = order.startTime || order.acceptedAt || 0;
    if (startedAt > 0) {
      elapsedSeconds = Number.isFinite(now) ? Math.max(0, (now - startedAt) / 1000) : 0;
      hasServiceTime = true;
      timeLabel = `已服務 ${formatDuration(elapsedSeconds)}`;
    }
  } else {
    // 專法規定：每一單的服務期間自「接單當下（acceptedAt）」起算，疊單／夾單重疊計時，
    // 第 2、3 單只要已接單並開始計時，實際金額就從 45 元地板起算並隨時間累進，不得顯示「待補」。
    const startedAt = order.startTime || order.acceptedAt || 0;
    if (startedAt > 0) {
      elapsedSeconds = Number.isFinite(now) ? Math.max(0, (now - startedAt) / 1000) : 0;
      hasServiceTime = true;
      timeLabel = `已接單 ${formatDuration(elapsedSeconds)}`;
    }
  }

  const estimateLabel = order.estTime > 0 ? `預估 ${order.estTime.toFixed(0)} 分` : '未提供';

  // 1) 預估金額
  let estimatedAmount: number | null = null;
  let estimatedSource: 'quote' | 'estimate' | 'none' = 'none';
  if (order.fee > 0) {
    estimatedAmount = order.fee;
    estimatedSource = 'quote';
  } else if (order.estTime > 0 && rules.legalPerMinuteRate > 0) {
    estimatedAmount = minimumBasicRewardForOrder(order.estTime * 60, rules);
    estimatedSource = 'estimate';
  }

  // 2) 實際算式（逐筆用自己的服務秒數）
  let actualMinutes: number | null = null;
  let actualAmount: number | null = null;
  let actualFormula = '待補（還沒有服務時間）';
  if (hasServiceTime && rules.legalPerMinuteRate > 0) {
    actualMinutes = roundServiceMinutes(elapsedSeconds, rules);
    actualAmount = minimumBasicRewardForOrder(elapsedSeconds, rules);
    const raw = rules.legalPerMinuteRate * actualMinutes;
    const floor = rules.legalMinBasicRewardPerOrder;
    actualFormula =
      floor > 0 && raw <= floor
        ? `${floor} 元地板（${actualMinutes} 分 × ${rules.legalPerMinuteRate} = ${raw.toFixed(2)}）`
        : `${rules.legalPerMinuteRate} × ${actualMinutes} 分 = ${raw.toFixed(2)} → ${money(actualAmount)}`;
  }

  // 3) 平台結算 = max(預估, 實際)
  const payoutAmount =
    estimatedAmount === null && actualAmount === null
      ? null
      : Math.max(estimatedAmount ?? 0, actualAmount ?? 0);

  const estimatedLabel =
    estimatedSource === 'quote'
      ? `${money(estimatedAmount as number)}${feeIsSplit ? '（分攤估計）' : '（報價）'}`
      : estimatedSource === 'estimate'
        ? `${money(estimatedAmount as number)}（依預估 ${order.estTime.toFixed(0)} 分回推）`
        : '待補';

  return {
    status,
    timeLabel,
    estimateLabel,
    estimatedAmount,
    estimatedSource,
    estimatedLabel,
    actualMinutes,
    actualAmount,
    actualFormula,
    actualLabel: actualAmount === null ? '待補' : money(actualAmount),
    actualCaption:
      actualMinutes === null
        ? '開始配送後從 45 元起算'
        : actualMinutes <= 11
          ? '45 元地板（11 分內都是 45）'
          : `45 元起、每分 ${rules.legalPerMinuteRate} 元累計`,
    bonusNote:
      actualAmount !== null && estimatedAmount !== null && actualAmount > estimatedAmount + 0.005
        ? `已超過預估 ${money(estimatedAmount)}，實領取實際（+${money(actualAmount - estimatedAmount)}）`
        : null,
    payoutAmount,
    payoutLabel: payoutAmount === null ? '待補' : money(payoutAmount),
    feeIsSplit: feeIsSplit && order.fee > 0,
    elapsedSeconds,
    feeLabel: payoutAmount === null ? '待補' : money(payoutAmount),
    trialLabel: actualAmount !== null && actualAmount > 0 ? `本單試算 ${money(actualAmount)}` : null,
  };
}
