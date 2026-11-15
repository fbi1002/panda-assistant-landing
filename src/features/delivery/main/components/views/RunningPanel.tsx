'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Clock, ClipboardList, Pencil, Trash2 } from 'lucide-react';
import type { Order, PendingUndoAction } from "@/features/delivery/main/types";
import { HUALIEN_FIXED_FEE } from "@/features/delivery/main/lib/offer-evaluation";
import { NET_PER_KM_MIN_DISTANCE_KM, NET_PER_KM_MIN_ELAPSED_SECONDS } from "@/features/delivery/main/lib/metrics";
import { RunFooterActions } from "@/features/delivery/main/components/views/RunFooterActions";

export interface RunningPanelProps {
    currentLegIndex: number;
    orders: Order[];
    activeElapsedTime: number;
    onDeliverOrder: (index: number) => void;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    globalEvalLevel: 'good' | 'consider' | 'reject' | 'neutral';
    globalCpm: number;
    totalPlannedFee: number;
    activeFee: number;
    activeEstTime: number;
    gpsDistanceKm: number;
    globalNetPerKm: number | null;
    distanceCorrectionEnabled: boolean;
    distanceResetUsed: boolean;
    resetDistanceOnce: () => void;
    completedOrders: Order[];
    sharedRunElapsedSeconds: number;
    projectedRemainingSeconds: number;
    gpsStatusText: string;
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
    pendingUndo: PendingUndoAction | null;
    undoNow: number;
    handleUndo: () => void;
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
    onDeliverOrder,
    onEditOrder,
    onDeleteOrder,
    globalEvalLevel,
    globalCpm,
    totalPlannedFee,
    activeFee,
    activeEstTime,
    gpsDistanceKm,
    globalNetPerKm,
    distanceCorrectionEnabled,
    distanceResetUsed,
    resetDistanceOnce,
    completedOrders,
    sharedRunElapsedSeconds,
    projectedRemainingSeconds,
    gpsStatusText,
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
    pendingUndo,
    undoNow,
    handleUndo,
}: RunningPanelProps) => {
    const evalToneClass =
        globalEvalLevel === 'good'
            ? 'text-emerald-600'
            : globalEvalLevel === 'consider'
              ? 'text-amber-600'
              : globalEvalLevel === 'reject'
                ? 'text-destructive'
                : 'text-primary';

    const undoSeconds = pendingUndo ? Math.max(0, Math.ceil((pendingUndo.expiresAt - undoNow) / 1000)) : 0;

    return (
        <div className="page-content">
            <Card className="overflow-hidden border-primary/20 bg-[linear-gradient(145deg,hsl(var(--primary)/0.12),hsl(var(--background))_55%)] shadow-[0_18px_42px_rgba(222,0,99,0.12)]">
                <CardHeader className="space-y-3 p-4 pb-0">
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
                        可直接標記送達、編輯或刪除目前訂單，並持續追蹤整體效率與 GPS 狀態。
                    </CardDescription>
                </CardHeader>

                <CardContent className="space-y-3 p-4">
                    <div className="grid grid-cols-3 gap-2">
                        <Button type="button" size="sm" className="h-10 rounded-2xl text-xs font-bold" onClick={() => onDeliverOrder(currentLegIndex)}>
                            送達
                        </Button>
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
                                收入 ${activeFee.toFixed(2)} / 預估 {activeEstTime.toFixed(0)} 分
                            </p>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-primary/15 bg-background/90 p-3">
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <Label className="text-xs font-semibold text-muted-foreground">淨利效率 / 距離</Label>
                                <p className="mt-1 text-[11px] text-muted-foreground">GPS 距離 {gpsDistanceKm.toFixed(2)} km</p>
                                {globalNetPerKm === null && (
                                    <p className="mt-1 text-[11px] text-muted-foreground">
                                        至少滿 {NET_PER_KM_MIN_DISTANCE_KM.toFixed(1)} km 且 {Math.ceil(NET_PER_KM_MIN_ELAPSED_SECONDS / 60)} 分鐘後，才會顯示每公里淨利。
                                    </p>
                                )}
                                {distanceCorrectionEnabled && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        className="mt-2 h-8 rounded-xl px-3 text-[11px]"
                                        disabled={distanceResetUsed}
                                        onClick={resetDistanceOnce}
                                    >
                                        {distanceResetUsed ? '已重設一次' : '重設距離'}
                                    </Button>
                                )}
                            </div>
                            <p className="shrink-0 text-3xl font-black text-primary">
                                {globalNetPerKm !== null ? globalNetPerKm.toFixed(1) : '--'}
                            </p>
                        </div>
                    </div>
                </CardContent>

                <CardFooter className="border-t border-primary/10 px-4 py-3 text-[11px] text-foreground/75">
                    已完成 {completedOrders.length}/{orders.length} 單，累計 {Math.floor(sharedRunElapsedSeconds / 60)} 分，剩餘約 {Math.ceil(projectedRemainingSeconds / 60)} 分，GPS {gpsDistanceKm.toFixed(2)} km / {gpsStatusText}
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

            {pendingUndo && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-background/95 px-4 py-3 text-xs">
                    <div className="font-semibold">
                        {pendingUndo.type === 'cancel' ? '已取消跑單' : '已完成本單'}，可在 {undoSeconds} 秒內復原。
                    </div>
                    <Button size="sm" variant="secondary" className="h-8 rounded-xl px-3" onClick={handleUndo}>
                        復原
                    </Button>
                </div>
            )}
        </div>
    );
};