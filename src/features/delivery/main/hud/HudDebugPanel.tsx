'use client';

import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { X } from 'lucide-react';
import { describeHudStatus } from '@/features/delivery/main/hud/hud-controller';

export interface HudDebugPanelProps {
  visible: boolean;
  onClose: () => void;
  native: boolean;
  enabled: boolean;
  mode: 'full' | 'simple';
  autoSimplified: boolean;
  accepted: number;
  dropped: number;
  lastRaw: string;
  lastIntent: string;
  rulesVersion: string;
  hudSizeDp: { widthDp: number; heightDp: number };
  appState: string;
  onForceRefresh: () => void;
}

/**
 * 隱藏除錯面板：只有網址帶 `?hudDebug=1` 才顯示。
 * 目的：HUD 問題多半是「動作送了但沒生效」，需要當場看到
 * accepted / dropped / lastRaw / lastIntent，而不是只能翻 logcat。
 */
export const HudDebugPanel = ({
  visible,
  onClose,
  native,
  enabled,
  mode,
  autoSimplified,
  accepted,
  dropped,
  lastRaw,
  lastIntent,
  rulesVersion,
  hudSizeDp,
  appState,
  onForceRefresh,
}: HudDebugPanelProps) => {
  if (!visible) return null;

  const statusLine = describeHudStatus({
    native,
    enabled,
    mode,
    autoSimplified,
    accepted,
    dropped,
    lastRaw,
    lastIntent,
  });

  return (
    <Card className="fixed bottom-20 left-2 right-2 z-50 border-amber-400/60 bg-black/90 text-amber-50">
      <CardContent className="space-y-1.5 p-3 font-mono text-[10px] leading-snug">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-black tracking-wide text-amber-300">HUD DEBUG (?hudDebug=1)</p>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[10px] text-amber-200 hover:bg-amber-500/20"
              onClick={onForceRefresh}
            >
              切回完整版
            </Button>
            <Button size="icon" variant="ghost" className="h-6 w-6 text-amber-200 hover:bg-amber-500/20" onClick={onClose}>
              <X className="h-3 w-3" />
            </Button>
          </div>
        </div>
        <p className="break-all">{statusLine}</p>
        <p>
          appState={appState} | rules={rulesVersion} | size={Math.round(hudSizeDp.widthDp)}x
          {Math.round(hudSizeDp.heightDp)}dp
        </p>
        <p className="text-amber-200/80">
          判定原則：dup 增加＝native 重送被正確擋掉；lastIntent=ignore 代表前置條件不符（可看 reason）。
        </p>
      </CardContent>
    </Card>
  );
};
