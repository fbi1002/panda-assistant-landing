'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Clock, ClipboardList, Pencil, Trash2 } from 'lucide-react';
import type { Order } from "@/features/delivery/main/types";
import { HUALIEN_FIXED_FEE } from "@/features/delivery/main/lib/offer-evaluation";
import { ACTIVE_RATE_RULES, minimumBasicRewardForOrder, roundServiceMinutes, type RateRules } from "@/features/delivery/main/lib/rate-rules";
import { describeOrderCard } from "@/features/delivery/main/lib/order-display";
import { describeEstimateSource, type EstimateSource } from "@/features/delivery/main/lib/estimate-source";
import { RunFooterActions } from "@/features/delivery/main/components/views/RunFooterActions";
import { useNow } from "@/features/delivery/main/lib/use-now";

export interface RunningPanelProps {
    currentLegIndex: number;
    orders: Order[];
    /** 整趟起點（epoch ms）；本元件自帶 useNow 秒級計時，page 不必每秒重繪。 */
    runStartTime: number;
    /** 目前這一單的起算時間（epoch ms；疊單＝runStartTime、夾單＝acceptedAt）。 */
    activeStartedAt: number;
    rules?: RateRules;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    /** 切換目前聚焦配送中的訂單（同步至算單頁、佇列頁與 HUD）。 */
    onSelectOrder?: (index: number) => void;
    /**
     * 逐單完成（夾單必需）：夾單時「配送中」只認得 currentLegIndex 那一單，
     * 第二單在跑單頁看不到、也就無法先按它完成；所以列表要能直接指定第 N 單送達。
     * index === currentLegIndex 也允許傳入，上層走的是同一條完成路徑。
     */
    onDeliverOrder: (index: number) => void;
    globalEvalLevel: 'good' | 'consider' | 'reject' | 'neutral';
    globalCpm: number;
    totalPlannedFee: number;
    activeFee: number;
    activeEstTime: number;
    /** 這分鐘數的來源；算單面必須分得出來是平台給的、歷史推的、還是我自己改的。 */
    activeEstTimeSource?: EstimateSource;
    completedOrders: Order[];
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
    /** 小費與獎金：接單後才看得到，所以放在跑單頁填（不計入專法報酬）。 */
    tipInput: string;
    onTipChange: (value: string) => void;
    bonusInput: string;
    onBonusChange: (value: string) => void;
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
    runStartTime,
    activeStartedAt,
    rules = ACTIVE_RATE_RULES,
    onEditOrder,
    onDeleteOrder,
    onSelectOrder,
    onDeliverOrder,
    globalEvalLevel,
    globalCpm,
    totalPlannedFee,
    activeFee,
    activeEstTime,
    activeEstTimeSource = 'history',
    completedOrders,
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
    tipInput,
    onTipChange,
    bonusInput,
    onBonusChange,
}: RunningPanelProps) => {
    const evalToneClass =
        globalEvalLevel === 'good'
            ? 'text-emerald-300'
            : globalEvalLevel === 'consider'
              ? 'text-amber-300'
              : globalEvalLevel === 'reject'
                ? 'text-destructive'
                : 'text-primary';

    const now = useNow();
    const activeElapsedTime = Math.max(0, (now - activeStartedAt) / 1000);
    const sharedRunElapsedSeconds = Math.max(0, (now - runStartTime) / 1000);
    // 明細實證（666 筆）：最終發放 = max(預估報酬, 依實際服務時間算的金額)，跑得久才補差、跑得短不扣。
    // activeElapsedTime 的單位是「秒」，minimumBasicRewardForOrder 也吃秒，不要再乘 60。
    const legalNow = minimumBasicRewardForOrder(Math.max(0, activeElapsedTime), ACTIVE_RATE_RULES);
    // 這一單自己還剩多少秒（原本「剩餘」只算後面幾單，單單跑時會顯示 0 分）。
    const activeRemainingSeconds = Math.max(0, activeEstTime * 60 - activeElapsedTime);
    const remainingMinutes = Math.max(
        Math.ceil(activeRemainingSeconds / 60),
        Math.ceil(projectedRemainingSeconds / 60),
    );
    const payoutNowValue = Math.max(activeFee, legalNow);
    const payoutNow = { payout: payoutNowValue, gap: Math.max(0, payoutNowValue - activeFee) };
    const serviceMinutes = roundServiceMinutes(Math.max(0, activeElapsedTime), ACTIVE_RATE_RULES);
    const rawNow = ACTIVE_RATE_RULES.legalPerMinuteRate * serviceMinutes;
    const formulaNow =
      ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder > 0 && rawNow <= ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder
        ? `${ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder} 元地板`
        : `${ACTIVE_RATE_RULES.legalPerMinuteRate} × ${serviceMinutes} 分`;

    return (
        <div className="page-content flex flex-col gap-2">
            {/*
              版面重排（2026-11-22）：舊版用 h-full + overflow-hidden，內容一多就被卡片切掉
              （實機：本單資訊的「實領 $48.00」貼著邊界被裁切）。改成自然高度、不再裁切，
              並把四塊資訊整併成「2 大 + 3 小」的節奏，視覺更整齊。
            */}
            <Card className="border-border/60 bg-card/80 shadow-[0_10px_28px_rgba(0,0,0,0.45)]">
                <CardHeader className="border-b border-white/10 p-3 pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-[0.32em] text-primary/80">Running</p>
                            <p className="mt-1 truncate text-2xl font-black leading-none tracking-tight text-foreground">
                                第 {currentLegIndex + 1} / {orders.length} 單
                            </p>
                        </div>
                        <div className="flex items-center gap-1.5 rounded-2xl border border-primary/30 bg-primary/15 px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                            <Clock className="h-4 w-4 text-primary" />
                            <span className="text-lg font-black tabular-nums text-primary">{formatMmSs(activeElapsedTime)}</span>
                        </div>
                    </div>
                </CardHeader>

                <CardContent className="space-y-2 p-3 pt-0">
                    <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-2xl border border-border/60 border-l-[3px] border-l-primary/70 bg-background/70 p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                            <p className="text-[10px] font-semibold text-muted-foreground">整體效率</p>
                            <p className={`mt-0.5 text-2xl font-black leading-none tabular-nums ${evalToneClass}`}>
                                {globalCpm > 0 ? globalCpm.toFixed(1) : '--'}
                                <span className="ml-1 text-[10px] font-bold text-muted-foreground">元/分</span>
                            </p>
                            <p className="mt-1 text-[10px] text-muted-foreground">總預估 ${totalPlannedFee.toFixed(2)}</p>
                        </div>
                        <div className="rounded-2xl border border-border/60 border-l-[3px] border-l-emerald-400/70 bg-background/70 p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                            <p className="text-[10px] font-semibold text-muted-foreground">本單實領</p>
                            <p className="mt-0.5 text-2xl font-black leading-none tabular-nums text-primary">
                                ${payoutNow.payout.toFixed(0)}
                                {payoutNow.gap > 0 && (
                                    <span className="ml-1 text-[10px] font-bold text-emerald-400">+{payoutNow.gap.toFixed(0)}</span>
                                )}
                            </p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                                預估 ${activeFee.toFixed(0)} · 抓 {activeEstTime.toFixed(0)} 分
                                {activeEstTime > 0 ? (
                                    <span
                                        className={
                                            activeEstTimeSource === 'manual'
                                                ? 'ml-1 font-semibold text-amber-300'
                                                : activeEstTimeSource === 'platform'
                                                  ? 'ml-1 font-semibold text-emerald-300'
                                                  : 'ml-1'
                                        }
                                    >
                                        （{describeEstimateSource(activeEstTimeSource)}）
                                    </span>
                                ) : null}
                            </p>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-center">
                        <div className="rounded-xl border border-border/50 bg-background/50 px-1 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                            <p className="text-[9px] font-semibold text-muted-foreground">元 / 時</p>
                            <p className="text-sm font-black tabular-nums">{globalCpm > 0 ? Math.round(globalCpm * 60) : '--'}</p>
                        </div>
                        <div className="rounded-xl border border-border/50 bg-background/50 px-1 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                            <p className="text-[9px] font-semibold text-muted-foreground">已跑</p>
                            <p className="text-sm font-black tabular-nums">{formatMmSs(sharedRunElapsedSeconds)}</p>
                        </div>
                        <div className="rounded-xl border border-border/50 bg-background/50 px-1 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                            <p className="text-[9px] font-semibold text-muted-foreground">剩餘</p>
                            {/* 剩餘＝這一單還剩多少與後面待送的較大者（疊單時間重疊，不能相加）。 */}
                            <p className="text-sm font-black tabular-nums">{remainingMinutes} 分</p>
                        </div>

                    </div>
                    {/*
                        小費／獎金：接單前看不到，接單後才填（2026-11-23 使用者要求搬到此頁）。
                        小費依專法不計入報酬，只記錄實拿；獎金亦同。
                    */}
                    <div className="grid w-full grid-cols-2 gap-1.5">
                        <div className="rounded-xl border border-border/50 bg-background/50 px-2 py-1.5">
                            <Label htmlFor="run-tip" className="text-[10px] font-semibold text-muted-foreground">小費</Label>
                            <Input
                                id="run-tip"
                                inputMode="decimal"
                                className="h-7 border-0 bg-transparent px-0 text-sm font-black tabular-nums shadow-none focus-visible:ring-0"
                                placeholder="0"
                                value={tipInput}
                                onChange={(event) => onTipChange(event.target.value.replace(/[^0-9.]/g, ""))}
                            />
                        </div>
                        <div className="rounded-xl border border-border/50 bg-background/50 px-2 py-1.5">
                            <Label htmlFor="run-bonus" className="text-[10px] font-semibold text-muted-foreground">獎金（選填）</Label>
                            <Input
                                id="run-bonus"
                                inputMode="decimal"
                                className="h-7 border-0 bg-transparent px-0 text-sm font-black tabular-nums shadow-none focus-visible:ring-0"
                                placeholder="0"
                                value={bonusInput}
                                onChange={(event) => onBonusChange(event.target.value.replace(/[^0-9.]/g, ""))}
                            />
                        </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/50 bg-background/50 px-2.5 py-1.5">
                        <p className="min-w-0 truncate text-[11px] text-muted-foreground">
                            實際 {formulaNow} = <b className="tabular-nums text-foreground/90">${legalNow.toFixed(2)}</b>
                            <span className="ml-2">已完成 {completedOrders.length}/{orders.length}</span>
                        </p>
                        <div className="flex shrink-0 gap-1.5">
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 rounded-xl px-2.5 text-[11px] font-semibold"
                                onClick={() => onEditOrder(currentLegIndex)}
                            >
                                <Pencil className="mr-1 h-3 w-3" />
                                編輯
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 rounded-xl border-destructive/40 px-2.5 text-[11px] font-semibold text-destructive hover:text-destructive"
                                onClick={() => onDeleteOrder(currentLegIndex)}
                            >
                                <Trash2 className="mr-1 h-3 w-3" />
                                刪除
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {runLowFeeWarning && (
                <div className="rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs font-semibold text-destructive">
                    本趟總收入 ${totalPlannedFee.toFixed(2)} 低於底線 ${runMinExpectedFee.toFixed(2)}。請再確認是否值得跑，尤其固定加給只有 ${HUALIEN_FIXED_FEE} 時更要小心。
                </div>
            )}

            {/*
              逐單狀態列表（夾單必需）：「本單卡片」只渲染 currentLegIndex 那一單，
              夾單時第二單在跑單頁完全看不到，也就無法先按它完成；
              這裡列出所有 orders，每列一顆「完成」鈕，交由上層決定實際完成路徑。
            */}
            <Card className="border-border/70 bg-card/95 shadow-sm">
                <CardContent className="p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <Label className="text-sm font-semibold text-foreground">逐單狀態</Label>
                        <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
                            已完成 {completedOrders.length}/{orders.length}
                        </span>
                    </div>
                    <div className="space-y-1.5">
                        {orders.map((order, index) => {
                            const isCompleted = order.status === 'completed';
                            const isSelected = !isCompleted && index === currentLegIndex;
                            // 使用者可能先完成後面那一單，此時 currentLegIndex 未必是 'active'，
                            // 所以除了 status 之外再用索引判斷，避免「配送中」標錯人。
                            const statusLabel = isCompleted
                                ? '已完成'
                                : isSelected
                                    ? '配送中'
                                    : '待送';
                            const statusClass = isCompleted
                                ? 'border-border/60 bg-muted text-muted-foreground'
                                : statusLabel === '配送中'
                                    ? 'border-primary/30 bg-primary/15 text-primary'
                                    : 'border-border/60 bg-background/60 text-foreground/70';
                            const cardView = describeOrderCard({
                                order,
                                now,
                                isActive: isSelected,
                                rules,
                                feeIsSplit: Boolean(order.feeSplit),
                            });
                            return (
                                <div
                                    key={order.id}
                                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition-colors ${
                                        isSelected
                                            ? 'border-primary/50 bg-primary/10'
                                            : 'border-border/50 bg-background/50'
                                    }`}
                                >
                                    <button
                                        type="button"
                                        disabled={isCompleted || !onSelectOrder}
                                        onClick={() => onSelectOrder?.(index)}
                                        className="min-w-0 flex-1 text-left disabled:cursor-default"
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <span className="whitespace-nowrap text-xs font-black text-foreground">第 {index + 1} 單</span>
                                            <span className={`whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${statusClass}`}>
                                                {statusLabel}
                                            </span>
                                        </div>
                                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                            {/* 金額加 whitespace-nowrap：窄版面時「$120」不能被拆成兩行 */}
                                            <span className="whitespace-nowrap font-bold tabular-nums text-foreground/90">
                                                報價 ${(Number(order.fee) || 0).toFixed(0)}
                                            </span>
                                            <span className="whitespace-nowrap font-bold tabular-nums text-primary">
                                                實際 {cardView.actualLabel}
                                            </span>
                                            <span className="whitespace-nowrap tabular-nums">
                                                {cardView.timeLabel}
                                            </span>
                                        </div>
                                    </button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={isCompleted ? 'outline' : 'default'}
                                        className="h-8 shrink-0 whitespace-nowrap rounded-xl px-3 text-[11px] font-bold"
                                        disabled={isCompleted}
                                        onClick={() => onDeliverOrder(index)}
                                    >
                                        {isCompleted ? '已完成' : '完成'}
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                </CardContent>
            </Card>

            <Card className="border-border/70 bg-card/90 shadow-sm">
                <CardContent className="flex items-center justify-between gap-3 p-4">
                    <div>
                        <Label className="text-sm font-semibold text-foreground">待送佇列</Label>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                            還有 {pendingQueueCount} 單未完成，可前往佇列重新安排配送順序。
                        </p>
                    </div>
                    <Button type="button" variant="outline" className="h-10 rounded-2xl px-4 text-xs font-semibold" onClick={openQueueTab}>
                        <ClipboardList className="mr-1 h-4 w-4" />
                        查看佇列
                    </Button>
                </CardContent>
            </Card>

            <div className="sticky bottom-[calc(3.7rem+env(safe-area-inset-bottom))] z-20">
                <RunFooterActions
                    longPressConfirmEnabled={longPressConfirmEnabled}
                    handleCancelRun={handleCancelRun}
                    setActiveModal={setActiveModal}
                    isLastLeg={isLastLeg}
                    handleLegCompleteWithUndo={handleLegCompleteWithUndo}
                    handleLegComplete={handleLegComplete}
                />
            </div>
        </div>
    );
};