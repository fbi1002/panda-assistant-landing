'use client';

import * as React from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type LongPressVariant = 'default' | 'secondary' | 'destructive' | 'outline' | 'ghost' | 'link';

export type LongPressSize = 'default' | 'sm' | 'lg' | 'icon';

export interface LongPressActionButtonProps {
  /** 長按達標後要執行的動作。 */
  onAction: () => void;
  /** 按鈕內容（文字或 JSX）。 */
  children: React.ReactNode;
  variant?: LongPressVariant;
  size?: LongPressSize;
  className?: string;
  /** 需要按住多久才算達標（毫秒），預設 900。 */
  holdMs?: number;
  disabled?: boolean;
  /** 選用：按住期間顯示的提示內容，未提供時維持顯示 children。 */
  holdHint?: React.ReactNode;
}

/** 預設長按時間（毫秒）：避免誤觸「取消跑單」這類不可逆操作。 */
const DEFAULT_HOLD_MS = 900;
/** 達標後的短暫完成視覺停留時間（毫秒）。 */
const COMPLETION_FLASH_MS = 220;

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

/**
 * 長按觸發的按鈕（用於「取消跑單」等安全確認）。
 *
 * - 以 pointer 事件計時：按住期間顯示進度條與 `holdHint`；未達 `holdMs` 就放手／離開／取消會復原。
 * - 以 `Button` 為底層，`variant` / `size` / `className` 樣式與其他按鈕一致。
 * - 支援鍵盤（長按 Space / Enter）與震動回饋；可獨立使用，不需要外部狀態。
 */
const LongPressActionButton = React.forwardRef<HTMLButtonElement, LongPressActionButtonProps>(
  function LongPressActionButton(
    {
      onAction,
      children,
      variant = 'default',
      size = 'default',
      className,
      holdMs = DEFAULT_HOLD_MS,
      disabled = false,
      holdHint,
    },
    forwardedRef
  ) {
    const [progress, setProgress] = React.useState(0);
    const [holding, setHolding] = React.useState(false);
    const [completed, setCompleted] = React.useState(false);

    const frameRef = React.useRef<number | null>(null);
    const flashRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const startedAtRef = React.useRef(0);
    const firedRef = React.useRef(false);

    const holdMsRef = React.useRef(holdMs);
    const actionRef = React.useRef(onAction);

    React.useEffect(() => {
      holdMsRef.current = holdMs;
    }, [holdMs]);

    React.useEffect(() => {
      actionRef.current = onAction;
    }, [onAction]);

    const clearFrame = React.useCallback(() => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    }, []);

    const clearFlash = React.useCallback(() => {
      if (flashRef.current !== null) {
        clearTimeout(flashRef.current);
        flashRef.current = null;
      }
    }, []);

    /** 清掉計時器但保留目前畫面狀態（給 unmount 用）。 */
    const clearTimers = React.useCallback(() => {
      clearFrame();
      clearFlash();
    }, [clearFlash, clearFrame]);

    /** 完整復原：取消計時並回到未按住的視覺。 */
    const reset = React.useCallback(() => {
      clearTimers();
      startedAtRef.current = 0;
      firedRef.current = false;
      setHolding(false);
      setProgress(0);
      setCompleted(false);
    }, [clearTimers]);

    React.useEffect(() => {
      if (disabled) reset();
    }, [disabled, reset]);

    React.useEffect(() => clearTimers, [clearTimers]);

    const begin = React.useCallback(() => {
      if (disabled) return;
      clearTimers();
      firedRef.current = false;
      startedAtRef.current = nowMs();
      setCompleted(false);
      setHolding(true);
      setProgress(0);

      const tick = () => {
        const duration = Math.max(120, holdMsRef.current);
        const elapsed = nowMs() - startedAtRef.current;
        const ratio = Math.min(1, elapsed / duration);
        setProgress(ratio);

        if (ratio >= 1) {
          frameRef.current = null;
          firedRef.current = true;
          setHolding(false);
          setCompleted(true);
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(35);
            } catch {
              /* 震動失敗不影響主流程 */
            }
          }
          actionRef.current();
          flashRef.current = setTimeout(() => {
            flashRef.current = null;
            setCompleted(false);
            setProgress(0);
          }, COMPLETION_FLASH_MS);
          return;
        }

        frameRef.current = requestAnimationFrame(tick);
      };

      frameRef.current = requestAnimationFrame(tick);
    }, [clearTimers, disabled]);

    /** 未達標就中斷：復原視覺；已達標則讓完成動畫自然跑完。 */
    const cancel = React.useCallback(() => {
      clearFrame();
      if (firedRef.current) return;
      if (startedAtRef.current === 0 && !holding) return;
      startedAtRef.current = 0;
      setHolding(false);
      setProgress(0);
    }, [clearFrame, holding]);

    const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      begin();
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.repeat) return;
      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        event.preventDefault();
        begin();
      }
    };

    const handleKeyUp = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        cancel();
      }
    };

    // 長按語意：任何 click（含鍵盤觸發的 click）都不另外觸發動作。
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const showHoldHint = holding && holdHint !== undefined && holdHint !== null;
    const percent = Math.round(progress * 100);

    return (
      <Button
        ref={forwardedRef}
        type="button"
        variant={variant}
        size={size}
        disabled={disabled}
        aria-disabled={disabled || undefined}
        data-holding={holding ? 'true' : 'false'}
        data-progress={percent}
        className={cn(
          'relative select-none touch-none overflow-hidden',
          holding && 'brightness-110',
          completed && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
          className
        )}
        onPointerDown={handlePointerDown}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={cancel}
        onClick={handleClick}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 bg-current opacity-20 transition-none"
          style={{ width: `${percent}%` }}
        />
        <span className="pointer-events-none relative z-10 flex items-center justify-center gap-1.5">
          {showHoldHint ? <span className="text-[11px] font-bold leading-tight">{holdHint}</span> : children}
        </span>
      </Button>
    );
  }
);

LongPressActionButton.displayName = 'LongPressActionButton';

export { LongPressActionButton, DEFAULT_HOLD_MS };
