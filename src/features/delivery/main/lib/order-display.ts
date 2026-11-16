import type { Order } from '../types';
import { minimumBasicRewardForOrder, type RateRules } from './rate-rules';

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
  /** 金額主標：$53.09 或 待補。 */
  feeLabel: string;
  /** 逐單試算（依實際服務時間算法定／平台金額）；缺時間時為 null。 */
  trialLabel: string | null;
  /** 這筆的金額是不是平均分攤出來的（只輸入整批總額時）。 */
  feeIsSplit: boolean;
  elapsedSeconds: number;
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

/**
 * 佇列／主畫面／HUB 共用的逐單顯示邏輯。
 *
 * 規則（使用者 2026-11-16 指定的驗收條件）：
 * - 配送中：顯示「已服務 mm:ss」，從這一筆自己的 startTime（沒有就用 acceptedAt）起算。
 * - 待送：顯示「已接單 mm:ss」，從這一筆自己的 acceptedAt 起算；沒有時間戳記就標「待補」。
 * - 已完成：固定在該筆的 actualDuration，顯示「實際 mm:ss」。
 * - 沒有逐單預估（estTime <= 0）一律顯示「未提供」。
 * - 有逐單報價就顯示到分；沒有就「待補」；分攤出來的金額另外標記。
 */
export function describeOrderCard({ order, now, isActive, rules, feeIsSplit = false }: DescribeOrderCardInput): OrderCardView {
  const completed = order.status === 'completed';
  const status: OrderCardStatus = completed ? '已完成' : isActive ? '配送中' : '待送';

  let elapsedSeconds = 0;
  let timeLabel = '待補';
  if (completed) {
    elapsedSeconds = Math.max(0, order.actualDuration || 0);
    timeLabel = `實際 ${formatDuration(elapsedSeconds)}`;
  } else if (isActive) {
    const startedAt = order.startTime || order.acceptedAt || 0;
    if (startedAt > 0) {
      elapsedSeconds = Math.max(0, (now - startedAt) / 1000);
      timeLabel = `已服務 ${formatDuration(elapsedSeconds)}`;
    } else {
      timeLabel = '待補';
    }
  } else if (order.acceptedAt && order.acceptedAt > 0) {
    timeLabel = `已接單 ${formatDuration(Math.max(0, (now - order.acceptedAt) / 1000))}`;
  }

  const estimateLabel = order.estTime > 0 ? `預估 ${order.estTime.toFixed(0)} 分` : '未提供';
  const feeLabel = order.fee > 0 ? `$${order.fee.toFixed(2)}` : '待補';

  const trial =
    elapsedSeconds > 0 && rules.legalPerMinuteRate > 0
      ? minimumBasicRewardForOrder(elapsedSeconds, rules)
      : null;

  return {
    status,
    timeLabel,
    estimateLabel,
    feeLabel,
    trialLabel: trial !== null && trial > 0 ? `本單試算 $${trial.toFixed(2)}` : null,
    feeIsSplit: feeIsSplit && order.fee > 0,
    elapsedSeconds,
  };
}
