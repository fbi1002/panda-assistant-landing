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

/**
 * 佇列卡片：一筆訂單一張卡，金額拆成三塊（2026-11-16 使用者要求）。
 *   1. 預估金額：平台報價（或只有預估時間時用公式回推）
 *   2. 平台結算：max(預估, 實際)
 *   3. 實際算式：這一筆自己的服務分鐘 × 4.0833（地板 45、進位 0.1），並把算式寫出來
 */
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
                        <div className="text-[11px] text-muted-foreground">預估金額</div>
                        <div className="text-xl font-bold leading-tight tabular-nums">
                            {view.estimatedAmount === null ? '待補' : `$${view.estimatedAmount.toFixed(2)}`}
                        </div>
                        <div className="text-[10px] leading-tight text-muted-foreground">
                            {view.estimatedSource === 'quote'
                                ? view.feeIsSplit ? '分攤估計' : '平台報價'
                                : view.estimatedSource === 'estimate'
                                    ? `依預估 ${order.estTime.toFixed(0)} 分回推`
                                    : '無報價'}
                        </div>
                    </div>
                    <div className="rounded-lg bg-primary/10 border border-primary/30 px-2 py-2 text-center">
                        <div className="text-[11px] text-primary/80">實際金額</div>
                        <div className="text-xl font-black leading-tight tabular-nums text-primary">{view.actualLabel}</div>
                        <div className="text-[10px] leading-tight text-muted-foreground">{view.actualCaption}</div>
                    </div>
                </div>

                <div className="rounded-lg border border-dashed border-border/80 bg-background/60 px-2 py-1.5">
                    <div className="text-[10px] font-semibold text-muted-foreground">實際算法</div>
                    <div className="text-[11px] leading-snug tabular-nums text-foreground/90">{view.actualFormula}</div>
                    {view.bonusNote && (
                        <div className="mt-0.5 text-[10px] font-semibold text-primary/90">{view.bonusNote}</div>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">{view.timeLabel}</span>
                    <span>{view.estimateLabel}</span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                    {/*
                      已完成的單不給再按：佇列的卡片在完成後還會留在畫面上（等上層刷新），
                      可重複點擊會讓同一單被重複結算／把 currentLegIndex 又往前推一次。
                      disabled 之外再壓低對比，讓「這顆按不動」一眼看得出來。
                    */}
                    <Button
                        type="button"
                        variant="default"
                        className={cn(
                            "h-10 px-2 text-[13px] font-bold",
                            order.status === 'completed' && "opacity-45 saturate-50"
                        )}
                        disabled={order.status === 'completed'}
                        onClick={() => onDeliverOrder(index)}
                        title={order.status === 'completed' ? '這一單已送達' : '標記送達（目前站點會一併推進）'}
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
