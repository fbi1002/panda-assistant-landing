'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ChevronsRight, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Order } from "@/features/delivery/main/types";

export const SortablePendingOrderCard = ({
    id,
    index,
    order,
    onEditOrder,
    onDeleteOrder,
    onDeliverOrder,
}: {
    id: string;
    index: number;
    order: Pick<Order, 'fee' | 'estTime'>;
    onEditOrder: (index: number) => void;
    onDeleteOrder: (index: number) => void;
    onDeliverOrder: (index: number) => void;
}) => {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
    const style: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <Card
            ref={setNodeRef}
            style={style}
            className={cn(
                "p-3.5 bg-card/95 border-border/80 shadow-[0_2px_10px_rgba(0,0,0,0.06)] select-none",
                isDragging && "opacity-90 ring-2 ring-primary/70 scale-[1.01]"
            )}
        >
            <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm flex items-center gap-1.5 text-foreground">
                        <button
                            type="button"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-primary/90 hover:bg-primary/10 border border-transparent hover:border-primary/30 active:scale-95 transition"
                            {...attributes}
                            {...listeners}
                            aria-label={`拖曳排序第 ${index + 1} 單`}
                        >
                            <GripVertical className="h-5 w-5" />
                        </button>
                        <ChevronsRight className="h-4 w-4 text-muted-foreground/80" />
                        第 {index + 1} 單
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">
                        待配送
                    </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-muted/40 border px-2 py-2 text-center">
                        <div className="text-[11px] text-muted-foreground">預估收入</div>
                        <div className="text-xl font-bold leading-tight">${order.fee.toFixed(2)}</div>
                    </div>
                    <div className="rounded-lg bg-muted/40 border px-2 py-2 text-center">
                        <div className="text-[11px] text-muted-foreground">預估時間</div>
                        <div className="text-xl font-bold leading-tight">~{order.estTime.toFixed(0)} 分</div>
                    </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                    <Button
                        type="button"
                        variant="default"
                        className="h-10 px-2 text-[13px] font-bold"
                        onClick={() => onDeliverOrder(index)}
                        title="標記送達"
                    >
                        送達
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-10 px-2 text-[13px] font-semibold"
                        onClick={() => onEditOrder(index)}
                        title="編輯訂單"
                    >
                        <Pencil className="h-3.5 w-3.5 mr-1" />
                        編輯
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-10 px-2 text-[13px] font-semibold text-destructive hover:text-destructive border-destructive/40"
                        onClick={() => onDeleteOrder(index)}
                        title="刪除訂單"
                    >
                        <Trash2 className="h-3.5 w-3.5 mr-1" />
                        刪除
                    </Button>
                </div>
            </div>
        </Card>
    );
};