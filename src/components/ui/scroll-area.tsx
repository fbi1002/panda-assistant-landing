import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * 捲動容器。專案沒有安裝 `@radix-ui/react-scroll-area`，
 * 因此用純 div + 原生捲軸實作（`overflow-auto` + 細捲軸樣式）。
 * `type` / `scrollHideDelay` 是為了與 Radix 版 API 相容而保留，實作上忽略。
 */
export interface ScrollAreaProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Radix API 相容欄位（本實作忽略）。 */
  type?: 'auto' | 'always' | 'scroll' | 'hover';
  /** Radix API 相容欄位（本實作忽略）。 */
  scrollHideDelay?: number;
  /** 主要捲動方向，預設垂直。 */
  orientation?: 'vertical' | 'horizontal';
  /** 內層 viewport 的額外 className。 */
  viewportClassName?: string;
  /** 取得內層 viewport 節點（等同 Radix ScrollArea 的 viewport ref 用途）。 */
  viewportRef?: React.Ref<HTMLDivElement>;
}

const ScrollArea = React.forwardRef<HTMLDivElement, ScrollAreaProps>(
  (
    {
      className,
      children,
      orientation = 'vertical',
      viewportClassName,
      viewportRef,
      type: _type,
      scrollHideDelay: _scrollHideDelay,
      ...props
    },
    ref
  ) => (
    <div ref={ref} className={cn('relative overflow-hidden', className)} {...props}>
      <div
        ref={viewportRef}
        className={cn(
          'h-full w-full rounded-[inherit]',
          orientation === 'vertical' ? 'overflow-y-auto overflow-x-hidden' : 'overflow-x-auto overflow-y-hidden',
          viewportClassName
        )}
      >
        {children}
      </div>
    </div>
  )
);
ScrollArea.displayName = 'ScrollArea';

const ScrollBar = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} aria-hidden className={cn('pointer-events-none absolute', className)} {...props} />
  )
);
ScrollBar.displayName = 'ScrollBar';

export { ScrollArea, ScrollBar };
