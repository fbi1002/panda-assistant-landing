'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ChevronsRight, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Order } from "@/features/delivery/main/types";
import type { RateRules } from "@/features/delivery/main/lib/rate-rules";
import { describeOrderCard } from "@/features/delivery/main/lib/order-display";

const STATUS_STYLE: Record<string, string> = {
    配送中: 'bg-primary text-primary-foreground border-primary',
    待送: 'bg-primary/10 text-primary border-primary/20',
    已完成: 'bg-muted text-muted-foreground border-border',
};

export const SortablePendingOrderCard = ({
    id,
    index,
    order,
    now,
    rules,
    isActive = false,
    feeIsSplit = false,
    draggable = true,
    onEditOrder,
    onDeleteOrder,
    onDeliverOrder,
}: {
    id: string;
    index: number;
    order: Order;
    now: number;
    rules: RateRules;
    isActive?: boolean;
    feeIsSplit?: boolean;
    draggable?: boolean;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    onDeliverOrder: (index: number) => void;
}) => {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !draggable });
    const style: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
    };
    const view = describeOrderCard({ order, now, isActive, rules, feeIsSplit });

    return (
        <Card
            ref={setNodeRef}
            style={style}
            className={cn(
                "p-3.5 bg-card/95 border-border/80 shadow-[0_2px_10px_rgba(0,0,0,0.06)] select-none",
                isActive && "border-primary/60 ring-1 ring-primary/40",
                isDragging && "opacity-90 ring-2 ring-primary/70 scale-[1.01]"
            )}
        >
            <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm flex items-center gap-1.5 text-foreground">
                        {draggable ? (
                            <button
                                type="button"
                                className="inline-flex h-11 w-11 items-center justify-center rounded-md text-primary/90 hover:bg-primary/10 border border-transparent hover:border-primary/30 active:scale-95 transition"
                                {...attributes}
                                {...listeners}
                                aria-label={`拖曳排序第 ${index + 1} 單`}
                            >
                                <GripVertical className="h-5 w-5" />
                            </button>
                        ) : (
                            <span className="inline-flex h-11 w-11 items-center justify-center text-primary/70">
                                <ChevronsRight className="h-4 w-4" />
                            </span>
                        )}
                        第 {index + 1} 單
                    </div>
                    <span className={cn('text-[11px] font-bold px-2 py-1 rounded-full border', STATUS_STYLE[view.status])}>
                        {view.status}
                    </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-muted/40 border px-2 py-2 text-center">
                        <div className="text-[11px] text-muted-foreground">本單報價</div>
                        <div className="text-xl font-bold leading-tight tabular-nums">{view.feeLabel}</div>
                        {view.feeIsSplit && <div className="text-[10px] text-primary/80">分攤估計</div>}
                    </div>
                    <div className="rounded-lg bg-muted/40 border px-2 py-2 text-center">
                        <div className="text-[11px] text-muted-foreground">
                            {view.status === '已完成' ? '實際用時' : view.status === '配送中' ? '已服務' : '等待中'}
                        </div>
                        <div className="text-xl font-bold leading-tight tabular-nums">{view.timeLabel.replace(/^\S+\s/, '')}</div>
                        <div className="text-[10px] text-muted-foreground">{view.estimateLabel}</div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">{view.timeLabel}</span>
                    {view.trialLabel && <span className="font-semibold text-primary/90">{view.trialLabel}</span>}
                </div>

                <div className="grid grid-cols-3 gap-2">
                    <Button
                        type="button"
                        variant="default"
                        className="h-10 px-2 text-[13px] font-bold"
                        onClick={() => onDeliverOrder(index)}
                        title="標記送達（目前站點會一併推進）"
                    >
                        送達
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-10 px-2 text-[13px] font-semibold"
                        onClick={() => onEditOrder(index)}
                        title="編輯這一筆的金額與時間"
                    >
                        <Pencil className="h-3.5 w-3.5 mr-1" />
                        編輯
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-10 px-2 text-[13px] font-semibold text-destructive hover:text-destructive border-destructive/40"
                        onClick={() => onDeleteOrder(index)}
                        title="刪除這一筆"
                    >
                        <Trash2 className="h-3.5 w-3.5 mr-1" />
                        刪除
                    </Button>
                </div>
            </div>
        </Card>
    );
};
