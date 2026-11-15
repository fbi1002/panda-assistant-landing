'use client';

import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import type { OfferEvalLevel } from '@/features/delivery/main/types';

export interface OfferSummaryProps {
  /** 專法第 7 條：基本報酬與獎金必須分開揭示，不可只顯示合計。 */
  breakdownText: string;
  legalMinApplied: boolean;
  level: OfferEvalLevel;
  minuteYield: number;
  totalReward: number;
  rewardExcludingTip: number;
  tipInput: string;
  onTipChange: (value: string) => void;
  normalizeMoneyInput: (value: string) => string;
  /** 專法第 9 條：平台須提供訂單預估完成時間，算單端也要能輸入。 */
  estTimeInput: string;
  onEstTimeChange: (value: string) => void;
}

const LEVEL_LABEL: Record<OfferEvalLevel, { text: string; className: string }> = {
  good: { text: '可接', className: 'bg-emerald-500/15 text-emerald-600' },
  consider: { text: '再想想', className: 'bg-amber-500/15 text-amber-600' },
  reject: { text: '不建議', className: 'bg-rose-500/15 text-rose-600' },
  neutral: { text: '待輸入', className: 'bg-muted text-muted-foreground' },
};

export const OfferSummary = ({
  breakdownText,
  legalMinApplied,
  level,
  minuteYield,
  totalReward,
  rewardExcludingTip,
  tipInput,
  onTipChange,
  normalizeMoneyInput,
  estTimeInput,
  onEstTimeChange,
}: OfferSummaryProps) => {
  const badge = LEVEL_LABEL[level] ?? LEVEL_LABEL.neutral;

  return (
    <Card className="mt-3 border-primary/15 bg-card/90">
      <CardContent className="space-y-3 p-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-black">報酬明細</p>
          <Badge className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${badge.className}`}>{badge.text}</Badge>
        </div>

        <p className="text-xs font-semibold text-muted-foreground">{breakdownText}</p>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-border/70 bg-background px-2 py-1.5">
            <p className="text-[10px] text-muted-foreground">報酬（不含小費）</p>
            <p className="text-sm font-black">${rewardExcludingTip.toFixed(0)}</p>
          </div>
          <div className="rounded-xl border border-border/70 bg-background px-2 py-1.5">
            <p className="text-[10px] text-muted-foreground">每分鐘</p>
            <p className="text-sm font-black">${minuteYield.toFixed(2)}</p>
          </div>
          <div className="rounded-xl border border-primary/20 bg-primary/5 px-2 py-1.5">
            <p className="text-[10px] text-primary/70">合計</p>
            <p className="text-sm font-black text-primary">${totalReward.toFixed(0)}</p>
          </div>
        </div>

        {legalMinApplied && (
          <p className="rounded-xl border border-sky-300/60 bg-sky-100/70 px-3 py-2 text-[11px] font-semibold text-sky-900">
            已套用法定基本報酬下限（45 元／單，依專法第 4 條進位規則計算）
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[11px] font-semibold text-muted-foreground">預估時間（分）</Label>
            <Input
              type="tel"
              inputMode="numeric"
              value={estTimeInput}
              onChange={(event) => onEstTimeChange(event.target.value.replace(/[^0-9]/g, ''))}
              placeholder="例：20"
              className="h-9 rounded-lg text-sm"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] font-semibold text-muted-foreground">小費（不計入報酬與評級）</Label>
            <Input
              type="tel"
              inputMode="numeric"
              value={tipInput}
              onChange={(event) => onTipChange(normalizeMoneyInput(event.target.value))}
              placeholder="選填"
              className="h-9 rounded-lg text-sm"
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
