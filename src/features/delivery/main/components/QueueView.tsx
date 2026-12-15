'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import type { Order } from "@/features/delivery/main/types";
import {
    DndContext,
    PointerSensor,
    TouchSensor,
    MouseSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { SortablePendingOrderCard } from "@/features/delivery/main/components/SortablePendingOrderCard";
import type { RateRules } from "@/features/delivery/main/lib/rate-rules";
import { describeOrderCard } from "@/features/delivery/main/lib/order-display";
import { useNow } from "@/features/delivery/main/lib/use-now";

type DeliveryAppState = 'idle' | 'running' | 'summary';

interface QueueRunStateSnapshot {
    orders: Order[];
    currentLegIndex: number;
}

interface QueueViewProps {
    appState: DeliveryAppState;
    /** 直接傳入最新 React 狀態，避免只讀 runStateRef 造成多單亂序完成後不同步。 */
    orders?: Order[];
    currentLegIndex?: number;
    runStateRef: React.MutableRefObject<QueueRunStateSnapshot>;
    rules: RateRules;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    onReorderOrder: (fromIndex: number, toIndex: number) => void;
    onDeliverOrder: (index: number) => void;
    onSelectOrder?: (index: number) => void;
    onBackToCalculator: () => void;
    /** 目標每分鐘收入（元/分）；用來判斷這批待送划不划算。 */
    targetPerMinute?: number;
}

export const QueueView = ({
    appState,
    orders: ordersProp,
    currentLegIndex: currentLegIndexProp,
    runStateRef,
    rules,
    onEditOrder,
    onDeleteOrder,
    onReorderOrder,
    onDeliverOrder,
    onBackToCalculator,
    targetPerMinute = 0,
}: QueueViewProps) => {
    // 佇列頁自帶秒級時鐘（僅 appState === 'running' 才跳），不再讓 page 每秒重繪。
    const now = useNow(appState === 'running');
    const { toast } = useToast();
    const queueSensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } })
    );

    const runState = runStateRef.current;
    const orders = Array.isArray(ordersProp) ? ordersProp : Array.isArray(runState?.orders) ? runState.orders : [];
    const currentLegIndex = Number.isInteger(currentLegIndexProp)
        ? (currentLegIndexProp as number)
        : Number.isInteger(runState?.currentLegIndex)
            ? runState.currentLegIndex
            : 0;

    if (appState !== 'running' || orders.length === 0) {
        return (
            <div className="page-content">
                <Card className="border-primary/15 bg-card/95 shadow-sm">
                    <CardContent className="p-6 text-center">
                        <p className="text-base font-black text-foreground">目前沒有進行中的跑單</p>
                        <p className="mt-2 text-sm text-muted-foreground">
                            先從計算器開始跑單，這裡才會顯示待送訂單，並支援拖曳排序。
                        </p>
                        <Button className="mt-5 h-11 rounded-2xl px-5 font-bold" onClick={onBackToCalculator}>
                            返回計算器
                        </Button>
                    </CardContent>
                </Card>
            </div>
        );
    }

    const pendingQueue: Array<{ order: Order; index: number; id: string }> = [];
    const pendingIdToIndex = new Map<string, number>();
    orders.forEach((order, index) => {
        // 支援多單亂序切換／完成：凡非目前焦點且未完成的單都必須出現在待送佇列，不可因 index < currentLegIndex 而消失。
        if (index === currentLegIndex || order.status === 'completed') return;
        const item = { order, index, id: order.id };
        pendingQueue.push(item);
        pendingIdToIndex.set(item.id, item.index);
    });

    const handleQueueDragEnd = (event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;

        const fromIndex = pendingIdToIndex.get(String(active.id));
        const toIndex = pendingIdToIndex.get(String(over.id));
        if (typeof fromIndex !== 'number' || typeof toIndex !== 'number') return;

        onReorderOrder(fromIndex, toIndex);
        toast({
            title: '待送順序已更新',
            description: `第 ${fromIndex + 1} 單已移動到第 ${toIndex + 1} 單的位置。`,
            action: (
                <ToastAction altText="復原排序" onClick={() => onReorderOrder(toIndex, fromIndex)}>
                    復原
                </ToastAction>
            ),
        });
    };

    const completedOrders = orders.filter((order) => order.status === 'completed');
    const currentOrder = orders[currentLegIndex];
    /*
     * 完成最後一單後 currentLegIndex 會停在那一單上，若不擋掉，
     * 已完成的卡片仍會被當成「配送中」渲染（還帶著可再按的送達鈕），
     * 看起來像沒送達成功。已完成的單一律交給下方「已完成」收合區。
     */
    const activeOrder = currentOrder && currentOrder.status === 'completed' ? null : currentOrder;

    return (
        <div className="page-content select-none">
            <Card className="border-primary/20 bg-[linear-gradient(145deg,hsl(var(--primary)/0.1),hsl(var(--background))_60%)] shadow-sm">
                <CardContent className="flex items-center justify-between gap-3 p-4">
                    <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary/70">Queue</p>
                        <p className="mt-1 text-lg font-black text-foreground">待送佇列</p>
                        <p className="mt-1 text-xs text-foreground/75">拖曳調整順序，讓下一步更清楚。</p>
                    </div>
                    <Button variant="outline" size="sm" className="h-9 rounded-2xl px-4" onClick={onBackToCalculator}>
                        回主畫面
                    </Button>
                </CardContent>
            </Card>

            {/**
              * 佇列總結：原本只有逐單卡片，看不到「這批待送划不划算」。
              * 專法下時間是重疊的（疊單同一段時間送兩單），整趟預估取最大值、不是相加。
              */}
            {(() => {
                // 只統計尚未完成的訂單（先完成第 2/3 單後不可繼續計入待送單數與合計）。
                const remaining = orders.filter((order) => order.status !== 'completed');
                const remainingFee = remaining.reduce((sum, order) => sum + (Number(order.fee) || 0), 0);
                const remainingMinutes = remaining.reduce(
                    (max, order) => Math.max(max, Number(order.estTime) || 0),
                    0,
                );
                const perMinute = remainingMinutes > 0 ? remainingFee / remainingMinutes : 0;
                const gap = targetPerMinute > 0 ? perMinute - targetPerMinute : 0;
                return (
                    <Card className="border-border/70 bg-card/95 shadow-sm">
                        <CardContent className="space-y-2 p-3">
                            <div className="grid grid-cols-4 gap-1.5 text-center">
                                <div className="rounded-xl bg-white/5 px-1 py-1.5">
                                    <p className="text-[9px] font-bold text-muted-foreground">待送</p>
                                    <p className="text-sm font-black">{remaining.length} 單</p>
                                </div>
                                <div className="rounded-xl bg-emerald-500/12 px-1 py-1.5">
                                    <p className="text-[9px] font-bold text-emerald-400/80">合計</p>
                                    <p className="text-sm font-black text-emerald-400">${remainingFee.toFixed(0)}</p>
                                </div>
                                <div className="rounded-xl bg-white/5 px-1 py-1.5">
                                    <p className="text-[9px] font-bold text-muted-foreground">預估</p>
                                    <p className="text-sm font-black">{remainingMinutes > 0 ? `${remainingMinutes} 分` : '—'}</p>
                                </div>
                                <div className="rounded-xl bg-white/5 px-1 py-1.5">
                                    <p className="text-[9px] font-bold text-muted-foreground">每分</p>
                                    <p className="text-sm font-black">{remainingMinutes > 0 ? perMinute.toFixed(2) : '—'}</p>
                                </div>
                            </div>
                            <p className="text-[11px] leading-snug text-muted-foreground">
                                {remainingMinutes > 0 && targetPerMinute > 0
                                    ? gap >= 0
                                        ? `目標 ${targetPerMinute} 元/分 → 已達標（多 ${gap.toFixed(2)}）`
                                        : `目標 ${targetPerMinute} 元/分 → 還差 ${Math.abs(gap).toFixed(2)} 元/分`
                                    : '填好每一單的預估分鐘，才能算這批的每分鐘產值。'}
                                {remaining.length > 1 ? '（疊單時間重疊，預估取最長的一單）' : ''}
                            </p>
                        </CardContent>
                    </Card>
                );
            })()}

            <Card className="border-border/70 bg-card/95 shadow-sm">
                <CardContent className="p-4">
                    <div className="mb-3 text-xs text-muted-foreground">
                        目前進度 {currentLegIndex + 1} / {orders.length} 單，長按下方卡片左側把手可重新安排配送順序。
                    </div>
                    {activeOrder && (
                        <div className="mb-3 space-y-2">
                            <p className="px-1 text-xs font-semibold text-muted-foreground">
                                配送中（第 {currentLegIndex + 1} 單，共 {orders.length} 單）
                            </p>
                            <SortablePendingOrderCard
                                id={`active-${activeOrder.id}`}
                                index={currentLegIndex}
                                order={activeOrder}
                                now={now}
                                rules={rules}
                                isActive
                                draggable={false}
                                feeIsSplit={Boolean(activeOrder.feeSplit)}
                                onEditOrder={onEditOrder}
                                onDeleteOrder={onDeleteOrder}
                                onDeliverOrder={onDeliverOrder}
                            />
                        </div>
                    )}
                    <p className="mb-2 px-1 text-xs font-semibold text-muted-foreground">待送（{pendingQueue.length}）</p>
                    {pendingQueue.length > 0 ? (
                        <DndContext sensors={queueSensors} collisionDetection={closestCenter} onDragEnd={handleQueueDragEnd}>
                            <SortableContext items={pendingQueue.map((item) => item.id)} strategy={verticalListSortingStrategy}>
                                <div className="space-y-2">
                                    {pendingQueue.map((item) => (
                                        <SortablePendingOrderCard
                                            key={item.id}
                                            id={item.id}
                                            index={item.index}
                                            order={item.order}
                                            now={now}
                                            rules={rules}
                                            feeIsSplit={Boolean(item.order.feeSplit)}
                                            onEditOrder={onEditOrder}
                                            onDeleteOrder={onDeleteOrder}
                                            onDeliverOrder={onDeliverOrder}
                                        />
                                    ))}
                                </div>
                            </SortableContext>
                        </DndContext>
                    ) : (
                        <Card className="border-dashed border-border/70 bg-muted/30">
                            <CardContent className="p-5 text-center text-sm text-muted-foreground">
                                目前沒有可排序的待送訂單。
                            </CardContent>
                        </Card>
                    )}
                </CardContent>
            </Card>

            {completedOrders.length > 0 && (
                <Accordion type="single" collapsible>
                    <AccordionItem value="completed" className="rounded-2xl border border-border/70 bg-card/90 px-4 shadow-sm">
                        <AccordionTrigger className="py-3 text-sm font-semibold">已完成 {completedOrders.length} 單</AccordionTrigger>
                        <AccordionContent className="space-y-2 pb-3">
                            {orders.map((order, index) => {
                                if (order.status !== 'completed') return null;
                                const view = describeOrderCard({
                                    order,
                                    now,
                                    isActive: false,
                                    rules,
                                    feeIsSplit: Boolean(order.feeSplit),
                                });
                                return (
                                    <Card key={order.id} className="border-border/70 bg-muted/35">
                                        <CardContent className="grid grid-cols-3 items-center gap-2 p-3">
                                            <div className="text-sm font-semibold text-muted-foreground">
                                                第 {index + 1} 單
                                                <div className="text-[10px] font-normal">{view.status}</div>
                                            </div>
                                            <div className="text-center">
                                                <div className="text-xs text-muted-foreground">本單報價</div>
                                                <div className="text-base font-black tabular-nums text-foreground">{view.feeLabel}</div>
                                                {view.feeIsSplit && <div className="text-[10px] text-primary/80">分攤估計</div>}
                                            </div>
                                            <div className="text-right">
                                                <div className="text-xs text-muted-foreground">實際用時</div>
                                                <div className="text-base font-black tabular-nums text-foreground">
                                                    {view.timeLabel.replace(/^\S+\s/, '')}
                                                </div>
                                                {view.trialLabel && <div className="text-[10px] text-primary/90">{view.trialLabel}</div>}
                                            </div>
                                        </CardContent>
                                    </Card>
                                );
                            })}
                        </AccordionContent>
                    </AccordionItem>
                </Accordion>
            )}
        </div>
    );
};