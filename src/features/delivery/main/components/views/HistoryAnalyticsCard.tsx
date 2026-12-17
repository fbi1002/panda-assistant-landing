'use client';

import React, { useMemo } from 'react';
import { computeHistoryAnalytics } from '@/features/delivery/main/lib/history-analytics';
import type { Run, OldRun } from '@/features/delivery/main/types';

export interface HistoryAnalyticsCardProps {
  runs: readonly (Run | OldRun)[];
}

/**
 * 戰績分析卡：時段淨時薪熱區＋平台補差與低效單統計。
 * 純顯示元件——計算全部委派 computeHistoryAnalytics（純函式），本卡只負責渲染。
 */
export const HistoryAnalyticsCard = ({ runs }: HistoryAnalyticsCardProps) => {
  const analytics = useMemo(() => computeHistoryAnalytics(runs), [runs]);
  const { slots, bestSlotKey, adjustmentStats } = analytics;

  if (runs.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-4">
        <p className="text-[11px] text-muted-foreground">目前區間尚無足夠跑單紀錄可分析時段熱區</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <section className="space-y-1.5">
        <h3 className="text-xs font-bold">時段淨時薪熱區</h3>
        <ul className="space-y-1">
          {slots.map((s) => {
            const isBest = s.key === bestSlotKey;
            return (
              <li key={s.key} className="flex items-center justify-between gap-2 text-[11px]">
                <span className={isBest ? 'font-bold' : 'text-muted-foreground'}>
                  {s.label}
                  {isBest ? <span className="ml-1 text-brand font-bold">黃金時段</span> : null}
                </span>
                <span className="tabular-nums">
                  ${s.netHourlyRate}/時・{s.orderCount} 單・疊單 {s.multiOrderRate}%
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="space-y-1.5 border-t border-border/60 pt-2">
        <h3 className="text-xs font-bold">平台補差與低效單統計</h3>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">補差趟數／佔比</span>
          <span className="tabular-nums font-semibold">
            {adjustmentStats.adjustedRuns} 趟 / {adjustmentStats.adjustedRatioPercent}%
          </span>
        </div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">累計補足金額</span>
          <span className="tabular-nums font-semibold text-emerald-400">
            +${adjustmentStats.totalAdjustmentAmount.toFixed(2)}
          </span>
        </div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">低效趟（&lt;4.5 元/分）</span>
          <span className="tabular-nums font-semibold">{adjustmentStats.lowEfficiencyRuns} 趟</span>
        </div>
      </section>
    </div>
  );
};