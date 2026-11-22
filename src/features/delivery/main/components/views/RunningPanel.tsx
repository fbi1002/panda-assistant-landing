'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Clock, ClipboardList, Pencil, Trash2 } from 'lucide-react';
import type { Order } from "@/features/delivery/main/types";
import { HUALIEN_FIXED_FEE } from "@/features/delivery/main/lib/offer-evaluation";
import { ACTIVE_RATE_RULES, minimumBasicRewardForOrder, roundServiceMinutes } from "@/features/delivery/main/lib/rate-rules";
import { RunFooterActions } from "@/features/delivery/main/components/views/RunFooterActions";

export interface RunningPanelProps {
    currentLegIndex: number;
    orders: Order[];
    activeElapsedTime: number;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    globalEvalLevel: 'good' | 'consider' | 'reject' | 'neutral';
    globalCpm: number;
    totalPlannedFee: number;
    activeFee: number;
    activeEstTime: number;
    completedOrders: Order[];
    sharedRunElapsedSeconds: number;
    projectedRemainingSeconds: number;
    runLowFeeWarning: boolean;
    runMinExpectedFee: number;
    pendingQueueCount: number;
    openQueueTab: () => void;
    longPressConfirmEnabled: boolean;
    handleCancelRun: () => void;
    setActiveModal: React.Dispatch<React.SetStateAction<string | null>>;
    isLastLeg: boolean;
    handleLegCompleteWithUndo: () => void;
    handleLegComplete: () => void;
}

const formatMmSs = (seconds: number) => {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    const mins = String(Math.floor(safeSeconds / 60)).padStart(2, '0');
    const secs = String(safeSeconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
};

export const RunningPanel = ({
    currentLegIndex,
    orders,
    activeElapsedTime,
    onEditOrder,
    onDeleteOrder,
    globalEvalLevel,
    globalCpm,
    totalPlannedFee,
    activeFee,
    activeEstTime,
    completedOrders,
    sharedRunElapsedSeconds,
    projectedRemainingSeconds,
    runLowFeeWarning,
    runMinExpectedFee,
    pendingQueueCount,
    openQueueTab,
    longPressConfirmEnabled,
    handleCancelRun,
    setActiveModal,
    isLastLeg,
    handleLegCompleteWithUndo,
    handleLegComplete,
}: RunningPanelProps) => {
    const evalToneClass =
        globalEvalLevel === 'good'
            ? 'text-emerald-300'
            : globalEvalLevel === 'consider'
              ? 'text-amber-300'
              : globalEvalLevel === 'reject'
                ? 'text-destructive'
                : 'text-primary';

    // 明細實證（666 筆）：最終發放 = max(預估報酬, 依實際服務時間算的金額)，跑得久才補差、跑得短不扣。
    // activeElapsedTime 的單位是「秒」，minimumBasicRewardForOrder 也吃秒，不要再乘 60。
    const legalNow = minimumBasicRewardForOrder(Math.max(0, activeElapsedTime), ACTIVE_RATE_RULES);
    const payoutNowValue = Math.max(activeFee, legalNow);
    const payoutNow = { payout: payoutNowValue, gap: Math.max(0, payoutNowValue - activeFee) };
    const serviceMinutes = roundServiceMinutes(Math.max(0, activeElapsedTime), ACTIVE_RATE_RULES);
    const rawNow = ACTIVE_RATE_RULES.legalPerMinuteRate * serviceMinutes;
    const formulaNow =
      ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder > 0 && rawNow <= ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder
        ? `${ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder} 元地板`
        : `${ACTIVE_RATE_RULES.legalPerMinuteRate} × ${serviceMinutes} 分`;

    return (
        <div className="page-content flex h-full min-h-0 flex-col gap-1.5">
            <Card className="overflow-hidden border-primary/20 bg-[linear-gradient(145deg,hsl(var(--primary)/0.12),hsl(var(--background))_55%)] shadow-[0_18px_42px_rgba(222,0,99,0.12)]">
                <CardHeader className="space-y-2 p-3 pb-0">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary/70">Running</p>
                            <CardTitle className="mt-1 text-lg font-black text-foreground">
                                第 {currentLegIndex + 1} / {orders.length} 單
                            </CardTitle>
                        </div>
                        <div className="rounded-full border border-primary/20 bg-background/85 px-3 py-1.5 text-right shadow-sm">
                            <p className="text-[10px] font-semibold text-muted-foreground">本單計時</p>
                            <p className="flex items-center gap-1 text-base font-black text-primary">
                                <Clock className="h-4 w-4" />
                                {formatMmSs(activeElapsedTime)}
                            </p>
                        </div>
                    </div>
                    <CardDescription className="text-xs text-foreground/75">
                        可直接編輯或刪除目前訂單，送達與換站用下方的「下一單」；報酬只看服務時間（GPS 已停用）。
                    </CardDescription>
                </CardHeader>

                <CardContent className="space-y-2 p-3">
                    <div className="grid grid-cols-2 gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-10 rounded-2xl text-xs font-semibold" onClick={() => onEditOrder(currentLegIndex)}>
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            編輯
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-10 rounded-2xl border-destructive/40 text-xs font-semibold text-destructive hover:text-destructive"
                            onClick={() => onDeleteOrder(currentLegIndex)}
                        >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            刪除
                        </Button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-2xl border border-border/70 bg-background/90 p-3">
                            <Label className="text-xs font-semibold text-muted-foreground">整體效率（元 / 分）</Label>
                            <p className={`mt-2 text-2xl font-black ${evalToneClass}`}>{globalCpm > 0 ? globalCpm.toFixed(1) : '--'}</p>
                            <p className="mt-1 text-[11px] text-muted-foreground">總預估收入 ${totalPlannedFee.toFixed(2)}</p>
                        </div>
                        <div className="rounded-2xl border border-border/70 bg-background/90 p-3">
                            <Label className="text-xs font-semibold text-muted-foreground">本單資訊</Label>
                            <p className="mt-2 text-2xl font-black text-primary">{formatMmSs(activeElapsedTime)}</p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                預估 ${activeFee.toFixed(2)} / 平台抓 {activeEstTime.toFixed(0)} 分
                            </p>
                            <p className="mt-1 text-[11px] tabular-nums text-foreground/70">
                                實際 {formulaNow} = ${legalNow.toFixed(2)}
                            </p>
                            <p className="mt-1 text-[11px] font-semibold text-foreground/80">
                                {payoutNow.gap > 0
                                    ? `實際 $${legalNow.toFixed(2)} → 實領 $${payoutNow.payout.toFixed(2)}（+$${payoutNow.gap.toFixed(2)}）`
                                    : `實際 $${legalNow.toFixed(2)} ｜ 實領 $${payoutNow.payout.toFixed(2)}`}
                            </p>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-primary/15 bg-background/90 p-3">
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <Label className="text-xs font-semibold text-muted-foreground">時間效益 / 工時</Label>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                    已跑 {formatMmSs(sharedRunElapsedSeconds)}，剩餘約 {Math.ceil(projectedRemainingSeconds / 60)} 分
                                </p>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                    專法報酬只看服務時間（GPS 已停用）
                                </p>
                            </div>
                            <div className="shrink-0 text-right">
                                <p className="text-3xl font-black text-primary">
                                    {globalCpm > 0 ? Math.round(globalCpm * 60) : '--'}
                                </p>
                                <p className="mt-1 text-[10px] text-muted-foreground">元 / 小時</p>
                            </div>
                        </div>
                    </div>
                </CardContent>

                <CardFooter className="border-t border-primary/10 px-4 py-3 text-[11px] text-foreground/75">
                    已完成 {completedOrders.length}/{orders.length} 單，累計 {Math.floor(sharedRunElapsedSeconds / 60)} 分，剩餘約 {Math.ceil(projectedRemainingSeconds / 60)} 分
                </CardFooter>
            </Card>

            {runLowFeeWarning && (
                <div className="rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs font-semibold text-destructive">
                    本趟總收入 ${totalPlannedFee.toFixed(2)} 低於底線 ${runMinExpectedFee.toFixed(2)}。請再確認是否值得跑，尤其固定加給只有 ${HUALIEN_FIXED_FEE} 時更要小心。
                </div>
            )}

            <Card className="border-border/70 bg-card/90 shadow-sm">
                <CardContent className="flex items-center justify-between gap-3 p-4">
                    <div>
                        <Label className="text-sm font-semibold text-foreground">待送佇列</Label>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                            還有 {pendingQueueCount} 單待處理，可前往佇列重新安排配送順序。
                        </p>
                    </div>
                    <Button type="button" variant="outline" className="h-10 rounded-2xl px-4 text-xs font-semibold" onClick={openQueueTab}>
                        <ClipboardList className="mr-1 h-4 w-4" />
                        查看佇列
                    </Button>
                </CardContent>
            </Card>

            <RunFooterActions
                longPressConfirmEnabled={longPressConfirmEnabled}
                handleCancelRun={handleCancelRun}
                setActiveModal={setActiveModal}
                isLastLeg={isLastLeg}
                handleLegCompleteWithUndo={handleLegCompleteWithUndo}
                handleLegComplete={handleLegComplete}
            />
        </div>
    );
};