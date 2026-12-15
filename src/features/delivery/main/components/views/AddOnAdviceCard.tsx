'use client';

import React from 'react';
import { computeAddOnAdvice, type AddOnRoute } from '@/features/delivery/main/lib/add-on-advice';
import { useNow } from '@/features/delivery/main/lib/use-now';
import type { RateRules } from '@/features/delivery/main/lib/rate-rules';

export interface AddOnAdviceCardProps {
  baseFee: number;
  plannedMinutes: number;
  runStartTime: number;
  running: boolean;
  addFee: number;
  addMinutes: number;
  route: AddOnRoute;
  targetPerMinute: number;
  dilutionTolerance: number;
  rules: RateRules;
}

/**
 * 夾單建議卡：原本在 page.tsx 用整頁每秒重繪的 now 計算，
 * 現在自己訂閱 useNow（僅跑單中跳秒），頁面本身不必再每秒重繪。
 */
export const AddOnAdviceCard = ({
  baseFee,
  plannedMinutes,
  runStartTime,
  running,
  addFee,
  addMinutes,
  route,
  targetPerMinute,
  dilutionTolerance,
  rules,
}: AddOnAdviceCardProps) => {
  const now = useNow(running);
  const elapsedMinutes =
    running && runStartTime > 0 ? Math.max(0, (now - runStartTime) / 60000) : 0;
  const advice = computeAddOnAdvice({
    baseFee,
    plannedMinutes,
    elapsedMinutes,
    addFee,
    addMinutes,
    route,
    targetPerMinute,
    dilutionTolerance,
    rules,
  });

  return (
    <div
      className={[
        'rounded-2xl border px-3 py-2 text-[11px] leading-snug',
        advice.level === 'good'
          ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
          : advice.level === 'warn'
            ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
            : advice.level === 'bad'
              ? 'border-destructive/40 bg-destructive/10 text-destructive'
              : 'border-border/60 bg-muted/30 text-muted-foreground',
      ].join(' ')}
    >
      <p className="font-bold tabular-nums">{advice.summary}</p>
      {advice.verdict ? <p className="mt-0.5 font-semibold">{advice.verdict}</p> : null}
    </div>
  );
};
