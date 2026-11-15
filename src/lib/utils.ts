import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * 合併 className：先用 clsx 攤平條件式類名，再用 tailwind-merge 解衝突
 * （後面的類別優先，例如 `px-2` 與 `px-4` 只留 `px-4`）。
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
