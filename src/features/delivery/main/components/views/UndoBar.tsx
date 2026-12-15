'use client';

import React from 'react';
import { Button } from '@/components/ui/button';
import type { PendingUndoAction } from '@/features/delivery/main/types';
import { undoSecondsLeft } from '@/features/delivery/main/lib/undo-restore';
import { useNow } from '@/features/delivery/main/lib/use-now';

export interface UndoBarProps {
  pendingUndo: PendingUndoAction | null;
  onUndo: () => void;
  /** 位置由頁面決定（跑單中沒有底部導覽列，可以更貼底）。 */
  className?: string;
}

/**
 * 全域復原列：只要 pendingUndo 存在就顯示，不受頁籤、appState、鍵盤影響。
 *
 * 位置刻意置頂（緊貼標頭下緣）而不是置底：
 * - 取消／完成時常剛打完金額，Android 的數字鍵盤會蓋住畫面下半部。
 *   實機實測（Pixel 6 API 35）：置底版被 IME 完全遮住，使用者看不到「復原」＝等於沒有復原。
 * - 也避開底部導覽列與 HUD。
 * 另外原本掛在 RunningPanel 裡（只有 appState === 'running' 才渲染），
 * 取消後 appState 變 'idle' → 元件卸載 → 「8 秒內可復原」永遠看不到。
 */
export const UndoBar = ({ pendingUndo, onUndo, className }: UndoBarProps) => {
  // 只有倒數列顯示時才每秒跳（onUndo 期間 pendingUndo=null，計時器自動停）。
  const realNow = useNow(!!pendingUndo);
  if (!pendingUndo) return null;
  const now = Math.max(realNow, Date.now());
  const seconds = undoSecondsLeft(pendingUndo, now);
  const label = pendingUndo.type === 'cancel' ? '已取消跑單' : '已完成本單';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-3 top-[calc(4.4rem+env(safe-area-inset-top))] z-40 flex items-center justify-between gap-3 rounded-2xl border border-primary/50 bg-background/95 px-4 py-3 text-xs shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur ${className ?? ''}`}
    >
      <div className="font-semibold">
        {label}，可在 {seconds} 秒內復原。
      </div>
      <Button size="sm" variant="secondary" className="h-9 shrink-0 rounded-xl px-4 text-xs font-bold" onClick={onUndo}>
        復原
      </Button>
    </div>
  );
};
