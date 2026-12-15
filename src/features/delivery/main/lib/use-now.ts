'use client';

import { useEffect, useState } from 'react';

/**
 * 秒級時鐘 hook：只有真的需要「每秒跳動」的元件才訂閱，
 * 取代 page.tsx 用單一 now state 令整頁（3000+ 行 JSX）每秒重繪。
 * active=false 時不開 interval（例如未跑單、沒有 undo 倒數）。
 */
export function useNow(active = true, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs]);
  return now;
}
