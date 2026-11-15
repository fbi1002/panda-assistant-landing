'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Ban, Calculator, Flag, Plus } from 'lucide-react';
import { LongPressActionButton } from "@/features/delivery/main/components/LongPressActionButton";

export interface RunFooterActionsProps {
    longPressConfirmEnabled: boolean;
    handleCancelRun: () => void;
    setActiveModal: React.Dispatch<React.SetStateAction<string | null>>;
    isLastLeg: boolean;
    handleLegCompleteWithUndo: () => void;
    handleLegComplete: () => void;
}

export const RunFooterActions = ({
    longPressConfirmEnabled,
    handleCancelRun,
    setActiveModal,
    isLastLeg,
    handleLegCompleteWithUndo,
    handleLegComplete,
}: RunFooterActionsProps) => {
    return (
        <div className="sticky bottom-0 z-20 mt-auto grid grid-cols-4 items-center gap-1.5 rounded-[1.25rem] border border-border/70 bg-background/95 px-1.5 py-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] backdrop-blur">
            {longPressConfirmEnabled ? (
                <LongPressActionButton variant="destructive" className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onAction={handleCancelRun}>
                    <span className="flex items-center justify-center gap-1">
                        <Ban className="h-4 w-4" />
                        取消
                        長按
                    </span>
                </LongPressActionButton>
            ) : (
                <Button variant="destructive" className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onClick={handleCancelRun}>
                    <Ban className="h-4 w-4" />
                    取消
                    長按
                </Button>
            )}
            <Button variant="secondary" className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onClick={() => setActiveModal('addOn')}>
                <Plus className="h-4 w-4" />
                加單
            </Button>
            <Button variant="secondary" className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onClick={() => setActiveModal('change')}>
                <Calculator className="h-4 w-4" />
                找零
            </Button>
            {longPressConfirmEnabled && isLastLeg ? (
                <LongPressActionButton className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onAction={handleLegCompleteWithUndo}>
                    <span className="flex items-center justify-center gap-1">
                        <Flag className="h-4 w-4" />
                        完成
                        長按
                    </span>
                </LongPressActionButton>
            ) : (
                <Button className="h-12 rounded-2xl text-xs font-bold outdoor-boost" onClick={isLastLeg ? handleLegCompleteWithUndo : handleLegComplete}>
                    <Flag className="h-4 w-4" />
                    {isLastLeg ? '完成' : '下一單'}
                </Button>
            )}
        </div>
    );
};