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

type DeliveryAppState = 'idle' | 'running' | 'summary';

interface QueueRunStateSnapshot {
    orders: Order[];
    currentLegIndex: number;
}

interface QueueViewProps {
    appState: DeliveryAppState;
    runStateRef: React.MutableRefObject<QueueRunStateSnapshot>;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    onReorderOrder: (fromIndex: number, toIndex: number) => void;
    onDeliverOrder: (index: number) => void;
    onBackToCalculator: () => void;
}

export const QueueView = ({
    appState,
    runStateRef,
    onEditOrder,
    onDeleteOrder,
    onReorderOrder,
    onDeliverOrder,
    onBackToCalculator,
}: QueueViewProps) => {
    const { toast } = useToast();
    const queueSensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } })
    );

    const runState = runStateRef.current;
    const orders = Array.isArray(runState?.orders) ? runState.orders : [];
    const currentLegIndex = Number.isInteger(runState?.currentLegIndex) ? runState.currentLegIndex : 0;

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
        if (index <= currentLegIndex || order.status !== 'pending') return;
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

            <Card className="border-border/70 bg-card/95 shadow-sm">
                <CardContent className="p-4">
                    <div className="mb-3 text-xs text-muted-foreground">
                        目前進度 {currentLegIndex + 1} / {orders.length} 單，長按下方卡片左側把手可重新安排配送順序。
                    </div>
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
                                const cpm = order.actualDuration > 0 ? order.fee / (order.actualDuration / 60) : 0;
                                return (
                                    <Card key={order.id} className="border-border/70 bg-muted/35">
                                        <CardContent className="grid grid-cols-3 items-center gap-2 p-3">
                                            <div className="text-sm font-semibold text-muted-foreground">第 {index + 1} 單</div>
                                            <div className="text-center">
                                                <div className="text-xs text-muted-foreground">收入</div>
                                                <div className="text-base font-black text-foreground">${order.fee.toFixed(2)}</div>
                                            </div>
                                            <div className="text-right">
                                                <div className="text-xs text-muted-foreground">元 / 分</div>
                                                <div className="text-base font-black text-foreground">{cpm.toFixed(1)}</div>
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