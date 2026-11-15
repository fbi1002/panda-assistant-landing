import * as React from 'react';

import { cn } from '@/lib/utils';

export type SeparatorOrientation = 'horizontal' | 'vertical';

export interface SeparatorProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: SeparatorOrientation;
  /** 純裝飾用（不進無障礙樹）。Radix API 相容欄位。 */
  decorative?: boolean;
}

/**
 * 分隔線。專案沒有安裝 `@radix-ui/react-separator`，因此用純 div 實作：
 * 以 `role="separator"` + `aria-orientation` 提供語意，`decorative` 時改用 `role="none"`。
 */
const Separator = React.forwardRef<HTMLDivElement, SeparatorProps>(
  ({ className, orientation = 'horizontal', decorative = false, ...props }, ref) => (
    <div
      ref={ref}
      role={decorative ? 'none' : 'separator'}
      aria-orientation={decorative ? undefined : orientation}
      className={cn(
        'shrink-0 bg-border',
        orientation === 'horizontal' ? 'h-[1px] w-full' : 'h-full w-[1px]',
        className
      )}
      {...props}
    />
  )
);
Separator.displayName = 'Separator';

export { Separator };
