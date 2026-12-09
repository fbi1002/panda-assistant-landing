export type SettlementPeriod = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface SettlementDateRange {
  startDate: string;
  endDate: string;
}

const parseDateKey = (dateKey: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
};

const toDateKey = (date: Date): string => date.toISOString().slice(0, 10);

const shiftDays = (date: Date, amount: number): Date => {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + amount);
  return shifted;
};

export const getSettlementDateRange = (
  period: SettlementPeriod,
  anchorDate: string
): SettlementDateRange | null => {
  const date = parseDateKey(anchorDate);
  if (!date) return null;

  if (period === 'day') {
    return { startDate: anchorDate, endDate: anchorDate };
  }
  if (period === 'week') {
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    const start = shiftDays(date, -mondayOffset);
    return { startDate: toDateKey(start), endDate: toDateKey(shiftDays(start, 6)) };
  }

  const monthIndex = date.getUTCMonth();
  const firstMonth = period === 'year'
    ? 0
    : period === 'quarter'
      ? Math.floor(monthIndex / 3) * 3
      : monthIndex;
  const monthsInPeriod = period === 'year' ? 12 : period === 'quarter' ? 3 : 1;
  const start = new Date(Date.UTC(date.getUTCFullYear(), firstMonth, 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), firstMonth + monthsInPeriod, 0));
  return { startDate: toDateKey(start), endDate: toDateKey(end) };
};

export const shiftSettlementAnchorDate = (
  anchorDate: string,
  period: SettlementPeriod,
  direction: -1 | 1
): string => {
  const date = parseDateKey(anchorDate);
  if (!date) return anchorDate;
  if (period === 'day') return toDateKey(shiftDays(date, direction));
  if (period === 'week') return toDateKey(shiftDays(date, direction * 7));

  const monthStep = period === 'year' ? 12 : period === 'quarter' ? 3 : 1;
  const targetMonth = date.getUTCMonth() + direction * monthStep;
  const targetMonthDate = new Date(Date.UTC(date.getUTCFullYear(), targetMonth, 1));
  const lastDay = new Date(Date.UTC(
    targetMonthDate.getUTCFullYear(),
    targetMonthDate.getUTCMonth() + 1,
    0
  )).getUTCDate();
  targetMonthDate.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return toDateKey(targetMonthDate);
};
