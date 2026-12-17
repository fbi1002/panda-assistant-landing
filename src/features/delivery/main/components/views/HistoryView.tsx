'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CentsInput } from "@/features/delivery/main/components/CentsInput";
import { HistoryAnalyticsCard } from './HistoryAnalyticsCard';
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChevronLeft, ChevronRight, FileDown, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { CsvExport, isAndroidNative } from "@/features/delivery/main/lib/native-plugins";
import { formatReconTimestamp, toCsvCell } from "@/features/delivery/main/lib/run-utils";
import { STATS_COLLAPSE_STATE_KEY } from "@/features/delivery/main/lib/storage-keys";
import { calcVehicleVariableCostPerKm, createDefaultVehicle, formatDurationText, getVehicleDisplayName, toMonthKeyFromDateKey } from "@/features/delivery/main/lib/settings-utils";
import {
    filterNonOverlappingSnapshots,
    listArchiveDateKeys,
    pickInitialDateKey,
    resolveHistoryRunDateKey,
    summarizeDay,
    toTaipeiDateKey,
} from "@/features/delivery/main/lib/archive-date";
import {
    getSettlementDateRange,
    shiftSettlementAnchorDate,
    type SettlementPeriod,
} from "@/features/delivery/main/lib/settlement-period";
import type { DailySnapshot, OldRun, Run, VehicleId, VehicleProfile } from "@/features/delivery/main/types";

type DeliveryAppState = 'idle' | 'running' | 'summary';
type HistoryRun = Run | OldRun;

export interface HistoryViewProps {
    dayOrders: number;
    dayTotal: number;
    history: HistoryRun[];
    vehicles: VehicleProfile[];
    activeVehicleId: VehicleId;
    handleExportCSV: () => void;
    handleExportBackupJson?: () => void;
    handleImportBackupJson?: (rawText: string) => { ok: boolean; message: string };
    handleNewShift: () => void;
    handleUpdateRun: (runId: string, patch: { fee?: number; durationSeconds?: number; platformPaid?: number }) => void;
    /** 修正「單筆」金額（連動重算整趟與補足）。 */
    handleUpdateOrderFee: (runId: string, orderIndex: number, fee: number) => void;
    /** 一次修正多筆單（面板）。 */
    handleUpdateOrdersFee: (runId: string, feesByIndex: Record<number, number>) => void;
    handleDeleteRun: (runId: string) => void;
    onlineSeconds: number;
    idleSeconds: number;
    deliverySeconds: number;
    takeRateEnabled: boolean;
    takeRatePercent: number;
    recentTakeRatePercent: number;
    acceptedOfferCount: number;
    appearedOfferCount: number;
    recentAcceptedOfferCount: number;
    recentAppearedOfferCount: number;
    appState: DeliveryAppState;
    currentRunDistanceKm: number;
    dailySnapshots: DailySnapshot[];
    monthlyMaintenanceCosts: Record<string, number>;
    setMonthlyMaintenanceCost: (monthKey: string, value: number) => void;
    handleClearPerformance: () => void;
    appendUsageLog?: (level: string, category: string, message: string, detail?: string) => void;
}

export const HistoryView = ({
    history,
    vehicles,
    activeVehicleId,
    handleExportCSV,
    handleExportBackupJson,
    handleImportBackupJson,
    handleNewShift,
    handleUpdateRun,
    handleUpdateOrderFee,
    handleUpdateOrdersFee,
    handleDeleteRun,
    onlineSeconds,
    idleSeconds,
    deliverySeconds,
    takeRateEnabled,
    takeRatePercent,
    recentTakeRatePercent,
    acceptedOfferCount,
    appearedOfferCount,
    recentAcceptedOfferCount,
    recentAppearedOfferCount,
    appState,
    currentRunDistanceKm,
    dailySnapshots,
    monthlyMaintenanceCosts,
    setMonthlyMaintenanceCost,
    handleClearPerformance,
    appendUsageLog,
}: HistoryViewProps) => {
    const records = useMemo<HistoryRun[]>(() => (Array.isArray(history) ? history : []), [history]);
    const snapshotRecords = useMemo<DailySnapshot[]>(() => (Array.isArray(dailySnapshots) ? dailySnapshots : []), [dailySnapshots]);
    const maintenanceByMonth = useMemo<Record<string, number>>(
        () => (monthlyMaintenanceCosts && typeof monthlyMaintenanceCosts === 'object' ? monthlyMaintenanceCosts : {}),
        [monthlyMaintenanceCosts]
    );
    const vehicleList = useMemo<VehicleProfile[]>(() => (Array.isArray(vehicles) ? vehicles : []), [vehicles]);
    const vehicleMap = useMemo(() => new Map(vehicleList.map((vehicle) => [vehicle.id, vehicle])), [vehicleList]);
    const activeVehicle = vehicleMap.get(activeVehicleId as VehicleId) || vehicleList[0] || createDefaultVehicle('vehicle1', 'ev_flat', '預設車輛', '預設');
    const fallbackVariableCostPerKm = calcVehicleVariableCostPerKm(activeVehicle);
    /*
     * 日期一律先換算成「亞洲台北時區的 YYYY-MM-DD」再比較。
     * 舊版用裝置本地時區 + 「推不出日期就算今天」兩個退路，會造成：
     *   1) 只有 HH:mm 的舊紀錄被算成今天 → 今日收入默默被放大（實測會多算錢）；
     *   2) 手機時區不是 +8 時，「今天」會偏一天。
     * 現在只認真的時間戳（完成時間 → 明細完成時間 → 接單時間 → run-<epoch> id），
     * 推不出來就回空字串，不歸入任何一天。
     */
    const [todayDateKey, setTodayDateKey] = useState<string>(() => toTaipeiDateKey(Date.now()));
    const [settlementPeriod, setSettlementPeriod] = useState<SettlementPeriod>('day');
    const [settlementAnchorDate, setSettlementAnchorDate] = useState<string>(() => toTaipeiDateKey(Date.now()));
    const [settlementAmountMode, setSettlementAmountMode] = useState<'gross' | 'net'>('gross');
    /*
     * 跨午夜自動換日。
     * App 常常整晚開著（收班後才看戰績），如果「今天」只在畫面初次渲染時算一次，
     * 隔天早上打開看到的還是昨天，昨日收入會被誤認為今日收入。
     * 這裡只更新「今天是哪一天」，不動任何歷史資料，
     * 也不會干擾正在瀏覽特定日期的使用者。
     */
    useEffect(() => {
        const tick = () => {
            const key = toTaipeiDateKey(Date.now());
            setTodayDateKey((prev) => (prev === key ? prev : key));
        };
        tick();
        const timer = window.setInterval(tick, 60_000);
        const onVisible = () => {
            if (document.visibilityState === 'visible') tick();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, []);
    const currentMonthKey = todayDateKey.slice(0, 7);
    const runDateKey = useCallback((run: HistoryRun): string => resolveHistoryRunDateKey(run), []);
    const monthKeyOfRun = useCallback((run: HistoryRun): string => {
        const key = resolveHistoryRunDateKey(run);
        return key ? key.slice(0, 7) : '';
    }, []);
    const availableDateKeys = useMemo(() => {
        const keys = new Set<string>([todayDateKey]);
        for (const key of listArchiveDateKeys(records as Run[])) {
            if (key) keys.add(key);
        }
        return Array.from(keys).sort((a, b) => b.localeCompare(a));
    }, [records, todayDateKey]);
    const [historyScope, setHistoryScope] = useState<'day' | 'month'>('day');
    const [selectedDateKey, setSelectedDateKey] = useState<string>(() => pickInitialDateKey([], Date.now()));
    const prevTodayKeyRef = useRef<string>(todayDateKey);
    const prevSettlementTodayKeyRef = useRef<string>(todayDateKey);
    // 跨午夜自動切換：若使用者原本就在看「今天」，自動切到新的一天；若正在看某特定歷史日則不打斷。
    useEffect(() => {
        if (prevTodayKeyRef.current !== todayDateKey) {
            setSelectedDateKey((current) => (current === prevTodayKeyRef.current ? todayDateKey : current));
            prevTodayKeyRef.current = todayDateKey;
        }
    }, [todayDateKey]);
    useEffect(() => {
        if (prevSettlementTodayKeyRef.current !== todayDateKey) {
            setSettlementAnchorDate((current) =>
                current === prevSettlementTodayKeyRef.current ? todayDateKey : current
            );
            prevSettlementTodayKeyRef.current = todayDateKey;
        }
    }, [todayDateKey]);
    const backupFileInputRef = useRef<HTMLInputElement | null>(null);
    const availableMonthKeys = useMemo(() => {
        const monthSet = new Set<string>([currentMonthKey]);
        records.forEach((run) => {
            const monthKey = monthKeyOfRun(run);
            if (monthKey) monthSet.add(monthKey);
        });
        snapshotRecords.forEach((snapshot) => {
            const monthKey = toMonthKeyFromDateKey(snapshot.date);
            if (monthKey) monthSet.add(monthKey);
        });
        Object.keys(maintenanceByMonth).forEach((monthKey) => {
            if (monthKey) monthSet.add(monthKey);
        });
        return Array.from(monthSet).sort((a, b) => b.localeCompare(a));
    }, [records, currentMonthKey, snapshotRecords, maintenanceByMonth, monthKeyOfRun]);
    const [selectedMonthKey, setSelectedMonthKey] = useState(currentMonthKey);
    // 戰績紀錄的行內編輯（收入／工時／平台實付）。舊版「編輯紀錄」實際會刪除該筆，已改為真正更新。
    const [editingRunId, setEditingRunId] = useState<string | null>(null);
    const [editFee, setEditFee] = useState('');
    const [editMinutes, setEditMinutes] = useState('');
    const [editPaid, setEditPaid] = useState('');
    /** 目前正在修正哪一筆單（key = runId#index）與其暫存金額。 */
    const [editingOrderKey, setEditingOrderKey] = useState<string | null>(null);
    const [editOrderFee, setEditOrderFee] = useState('');
    /** 「修正各單金額」面板：哪一趟、以及各單暫存值。 */
    const [feePanelRunId, setFeePanelRunId] = useState<string | null>(null);
    const [feePanelDraft, setFeePanelDraft] = useState<Record<number, string>>({});

    /** 只允許一個小數點、最多 6 位整數與 2 位小數。 */
    const normalizeEditNumber = (value: string): string => {
        const cleaned = value.replace(/[^\d.]/g, '');
        const firstDot = cleaned.indexOf('.');
        const intPart = (firstDot < 0 ? cleaned : cleaned.slice(0, firstDot)).slice(0, 6);
        if (firstDot < 0) return intPart;
        const decPart = cleaned.slice(firstDot + 1).replace(/\./g, '').slice(0, 2);
        return `${intPart}.${decPart}`;
    };

    useEffect(() => {
        if (availableMonthKeys.includes(selectedMonthKey)) return;
        setSelectedMonthKey(availableMonthKeys[0] || currentMonthKey);
    }, [availableMonthKeys, selectedMonthKey, currentMonthKey]);

    const resolveRunDistanceKm = (run: HistoryRun) => {
        const gpsDistance = Number(run.distanceKm || 0);
        const source = String(run.distanceSource || '').toLowerCase();
        if (source === 'gps') return gpsDistance > 0 ? gpsDistance : 0;
        if (!source && gpsDistance > 0) return gpsDistance;
        return 0;
    };

    const resolveRunVariableCostPerKm = useCallback((run: HistoryRun) => {
        if (typeof run.variableCostPerKm === 'number' && run.variableCostPerKm >= 0) {
            return run.variableCostPerKm;
        }
        const runVehicle = vehicleMap.get(run.vehicleId as VehicleId);
        if (runVehicle) return calcVehicleVariableCostPerKm(runVehicle);
        return fallbackVariableCostPerKm;
    }, [vehicleMap, fallbackVariableCostPerKm]);

    const todayRecords = useMemo(() => records.filter((run) => runDateKey(run) === todayDateKey), [records, runDateKey, todayDateKey]);
    const todaySummary = useMemo(() => summarizeDay(records as Run[], todayDateKey), [records, todayDateKey]);
    const selectedDaySummary = useMemo(() => summarizeDay(records as Run[], selectedDateKey), [records, selectedDateKey]);
    const todayOrderCount = todaySummary.orderCount;
    const todayTotalFee = todaySummary.grossIncome;
    const currentRunRideKm = appState === 'running' ? Math.max(0, Number(currentRunDistanceKm || 0)) : 0;
    const todayVariableCost = useMemo(
        () =>
            todayRecords.reduce((sum: number, r: any) => {
                const distanceKm = resolveRunDistanceKm(r);
                const variableCostPerKm = resolveRunVariableCostPerKm(r);
                return sum + distanceKm * variableCostPerKm;
            }, 0),
        [todayRecords, resolveRunVariableCostPerKm]
    );
    const todayNetProfit = todayTotalFee - todayVariableCost;
    // 專法報酬只看時間：今日工時與平均時薪才是主指標（距離僅供 GPS 對照）。
    const todayWorkSeconds = todaySummary.serviceSeconds;
    const todayHourlyRate = todaySummary.avgHourly;
    const todayMinutesPerOrder = todayOrderCount > 0 ? todayWorkSeconds / 60 / todayOrderCount : 0;

    const monthRecords = useMemo(() => records.filter((run) => monthKeyOfRun(run) === selectedMonthKey), [records, monthKeyOfRun, selectedMonthKey]);
    const monthLiveTotalFee = useMemo(() => monthRecords.reduce((sum: number, run) => sum + Number(run.fee || 0), 0), [monthRecords]);
    const monthLiveVariableCost = useMemo(
        () =>
            monthRecords.reduce((sum: number, r: any) => {
                const distanceKm = resolveRunDistanceKm(r);
                const variableCostPerKm = resolveRunVariableCostPerKm(r);
                return sum + distanceKm * variableCostPerKm;
            }, 0),
        [monthRecords, resolveRunVariableCostPerKm]
    );
    const monthSnapshotRecords = useMemo(
        () => snapshotRecords.filter((snapshot) => toMonthKeyFromDateKey(snapshot.date) === selectedMonthKey),
        [snapshotRecords, selectedMonthKey]
    );
    // 去重：當月已在 live history 內的日期，不再重複加計 dailySnapshots（只補算已被截斷的更舊日期）。
    const monthArchiveOnlySnapshots = useMemo(
        () => filterNonOverlappingSnapshots(monthRecords, monthSnapshotRecords),
        [monthRecords, monthSnapshotRecords]
    );
    const monthSnapshotTotalFee = useMemo(
        () => monthArchiveOnlySnapshots.reduce((sum: number, snapshot) => sum + Number(snapshot.grossIncome || 0), 0),
        [monthArchiveOnlySnapshots]
    );
    const monthSnapshotVariableCost = useMemo(
        () => monthArchiveOnlySnapshots.reduce((sum: number, snapshot) => sum + Number(snapshot.variableCost || 0), 0),
        [monthArchiveOnlySnapshots]
    );
    const monthTotalFee = monthLiveTotalFee + monthSnapshotTotalFee;
    const monthVariableCost = monthLiveVariableCost + monthSnapshotVariableCost;
    const monthMaintenanceCost = Math.max(0, Number(maintenanceByMonth[selectedMonthKey] || 0));
    const monthNetProfit = monthTotalFee - monthVariableCost - monthMaintenanceCost;
    const settlementRange = useMemo(
        () => getSettlementDateRange(settlementPeriod, settlementAnchorDate),
        [settlementPeriod, settlementAnchorDate]
    );
    const settlementSummary = useMemo(() => {
        if (!settlementRange) {
            return { orderCount: 0, grossIncome: 0, variableCost: 0, netProfit: 0 };
        }
        const periodRuns = records.filter((run) => {
            const dateKey = runDateKey(run);
            return dateKey >= settlementRange.startDate && dateKey <= settlementRange.endDate;
        });
        const periodSnapshots = snapshotRecords.filter(
            (snapshot) => snapshot.date >= settlementRange.startDate && snapshot.date <= settlementRange.endDate
        );
        const archiveOnlySnapshots = filterNonOverlappingSnapshots(periodRuns, periodSnapshots);
        const liveTotals = periodRuns.reduce(
            (totals, run) => {
                totals.orderCount += Number(run.orderCount) || 0;
                totals.grossIncome += Number(run.fee) || 0;
                totals.variableCost += resolveRunDistanceKm(run) * resolveRunVariableCostPerKm(run);
                return totals;
            },
            { orderCount: 0, grossIncome: 0, variableCost: 0 }
        );
        const archivedTotals = archiveOnlySnapshots.reduce(
            (totals, snapshot) => {
                totals.orderCount += Number(snapshot.orderCount) || 0;
                totals.grossIncome += Number(snapshot.grossIncome) || 0;
                totals.variableCost += Number(snapshot.variableCost) || 0;
                return totals;
            },
            { orderCount: 0, grossIncome: 0, variableCost: 0 }
        );
        const grossIncome = liveTotals.grossIncome + archivedTotals.grossIncome;
        const variableCost = liveTotals.variableCost + archivedTotals.variableCost;
        return {
            orderCount: liveTotals.orderCount + archivedTotals.orderCount,
            grossIncome,
            variableCost,
            netProfit: grossIncome - variableCost,
        };
    }, [records, runDateKey, resolveRunVariableCostPerKm, settlementRange, snapshotRecords]);

    const onlineHours = onlineSeconds > 0 ? onlineSeconds / 3600 : 0;
    const effectiveHourly = onlineHours > 0 ? todayTotalFee / onlineHours : 0;
    const netHourly = onlineHours > 0 ? todayNetProfit / onlineHours : 0;
    const deliveryHours = deliverySeconds > 0 ? deliverySeconds / 3600 : 0;
    const deliveryHourly = deliveryHours > 0 ? todayTotalFee / deliveryHours : 0;
    const idleRate = onlineSeconds > 0 ? (idleSeconds / onlineSeconds) * 100 : 0;

    const displayedRuns = useMemo(
        () =>
            historyScope === 'day'
                ? records.filter((run) => runDateKey(run) === selectedDateKey)
                : records.filter((run) => monthKeyOfRun(run) === selectedMonthKey),
        [historyScope, records, runDateKey, selectedDateKey, monthKeyOfRun, selectedMonthKey]
    );
    const monthSnapshotSummary = useMemo(
        () =>
            monthSnapshotRecords.reduce(
                (acc, item) => {
                    acc.orderCount += Number(item.orderCount || 0);
                    acc.distanceKm += Number(item.distanceKm || 0);
                    return acc;
                },
                { orderCount: 0, distanceKm: 0 }
            ),
        [monthSnapshotRecords]
    );

    const [statsOpenSections, setStatsOpenSections] = useState<string[]>([
        'stats-settlement',
        'stats-today',
        'stats-daily',
        'stats-month',
        'stats-cost',
        'stats-history',
    ]);
    const [dailySnapshotTab, setDailySnapshotTab] = useState<'browse' | 'export'>('browse');
    const [dailyBrowseMode, setDailyBrowseMode] = useState<'day' | 'month'>('day');
    const [browseDateFilter, setBrowseDateFilter] = useState('');
    const [browseMonthFilter, setBrowseMonthFilter] = useState(selectedMonthKey);
    const [exportStartDate, setExportStartDate] = useState('');
    const [exportEndDate, setExportEndDate] = useState('');
    const [snapshotExportFormat, setSnapshotExportFormat] = useState<'csv' | 'json'>('csv');
    const dailySnapshotExportingRef = useRef(false);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            const raw = localStorage.getItem(STATS_COLLAPSE_STATE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return;
            const normalized = parsed
                .map((item) => String(item || '').trim())
                .filter((item) => item.length > 0);
            if (normalized.length > 0) {
                setStatsOpenSections(Array.from(new Set(normalized)));
            }
        } catch (error) {
            console.error('Failed to restore statsCollapseState', error);
        }
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            localStorage.setItem(STATS_COLLAPSE_STATE_KEY, JSON.stringify(statsOpenSections));
        } catch (error) {
            console.error('Failed to persist statsCollapseState', error);
        }
    }, [statsOpenSections]);

    const logHistoryEvent = useCallback((event: string, detail: string) => {
        if (typeof appendUsageLog === 'function') {
            appendUsageLog('info', 'history', event, detail);
        }
    }, [appendUsageLog]);

    const handleStatsSectionChange = useCallback((nextOpen: string[]) => {
        const normalized = Array.from(new Set((nextOpen || []).map((item) => String(item || '').trim()).filter(Boolean)));
        setStatsOpenSections(normalized);
        logHistoryEvent('stats_section_toggle', `open=${normalized.join('|') || 'none'}`);
    }, [logHistoryEvent]);

    const sortedSnapshots = useMemo(
        () => snapshotRecords.slice().sort((a, b) => b.date.localeCompare(a.date)),
        [snapshotRecords]
    );
    const snapshotMonthKeys = useMemo(() => {
        const keys = new Set<string>();
        sortedSnapshots.forEach((snapshot) => {
            const monthKey = toMonthKeyFromDateKey(snapshot.date);
            if (monthKey) keys.add(monthKey);
        });
        return Array.from(keys).sort((a, b) => b.localeCompare(a));
    }, [sortedSnapshots]);

    useEffect(() => {
        if (!snapshotMonthKeys.length) return;
        if (snapshotMonthKeys.includes(browseMonthFilter)) return;
        setBrowseMonthFilter(snapshotMonthKeys[0]);
    }, [snapshotMonthKeys, browseMonthFilter]);

    const monthGroupedSnapshots = useMemo(() => {
        const grouped = new Map<string, DailySnapshot[]>();
        sortedSnapshots.forEach((snapshot) => {
            const key = toMonthKeyFromDateKey(snapshot.date) || 'unknown';
            if (!grouped.has(key)) {
                grouped.set(key, []);
            }
            grouped.get(key)!.push(snapshot);
        });
        return Array.from(grouped.entries())
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([monthKey, items]) => {
                const summary = items.reduce(
                    (acc, item) => {
                        acc.orderCount += Number(item.orderCount || 0);
                        acc.grossIncome += Number(item.grossIncome || 0);
                        acc.variableCost += Number(item.variableCost || 0);
                        acc.netProfit += Number(item.netProfit || 0);
                        acc.distanceKm += Number(item.distanceKm || 0);
                        return acc;
                    },
                    { orderCount: 0, grossIncome: 0, variableCost: 0, netProfit: 0, distanceKm: 0 }
                );
                return { monthKey, items, summary };
            });
    }, [sortedSnapshots]);

    const dayBrowseRecords = useMemo(() => {
        if (!browseDateFilter) return sortedSnapshots;
        return sortedSnapshots.filter((snapshot) => snapshot.date === browseDateFilter);
    }, [sortedSnapshots, browseDateFilter]);

    const monthBrowseRecords = useMemo(() => {
        if (!browseMonthFilter) return monthGroupedSnapshots;
        return monthGroupedSnapshots.filter((group) => group.monthKey === browseMonthFilter);
    }, [monthGroupedSnapshots, browseMonthFilter]);

    const snapshotDateBounds = useMemo(() => {
        if (sortedSnapshots.length === 0) {
            return { min: '', max: '' };
        }
        const dates = sortedSnapshots.map((item) => item.date).sort((a, b) => a.localeCompare(b));
        return {
            min: dates[0],
            max: dates[dates.length - 1],
        };
    }, [sortedSnapshots]);

    useEffect(() => {
        if (!snapshotDateBounds.min || !snapshotDateBounds.max) return;
        setExportStartDate((prev) => prev || snapshotDateBounds.min);
        setExportEndDate((prev) => prev || snapshotDateBounds.max);
    }, [snapshotDateBounds.min, snapshotDateBounds.max]);

    const normalizedExportRange = useMemo(() => {
        let start = exportStartDate || snapshotDateBounds.min;
        let end = exportEndDate || snapshotDateBounds.max;
        if (!start || !end) return { start: '', end: '' };
        if (start > end) {
            const temp = start;
            start = end;
            end = temp;
        }
        return { start, end };
    }, [exportStartDate, exportEndDate, snapshotDateBounds.min, snapshotDateBounds.max]);

    const snapshotExportRecords = useMemo(() => {
        const { start, end } = normalizedExportRange;
        if (!start || !end) return [];
        return sortedSnapshots.filter((snapshot) => snapshot.date >= start && snapshot.date <= end);
    }, [sortedSnapshots, normalizedExportRange]);

    const snapshotExportSummary = useMemo(() => {
        return snapshotExportRecords.reduce(
            (acc, item) => {
                acc.days += 1;
                acc.orderCount += Number(item.orderCount || 0);
                acc.grossIncome += Number(item.grossIncome || 0);
                acc.variableCost += Number(item.variableCost || 0);
                acc.netProfit += Number(item.netProfit || 0);
                acc.distanceKm += Number(item.distanceKm || 0);
                return acc;
            },
            { days: 0, orderCount: 0, grossIncome: 0, variableCost: 0, netProfit: 0, distanceKm: 0 }
        );
    }, [snapshotExportRecords]);

    const buildSnapshotExportFileName = useCallback((format: 'csv' | 'json', startDate: string, endDate: string) => {
        const compact = (dateKey: string) => (dateKey || '').replace(/-/g, '');
        return `daily-snapshots-${compact(startDate)}-${compact(endDate)}.${format}`;
    }, []);

    const triggerDownload = useCallback((fileName: string, content: string, mimeType: string) => {
        const blob = new Blob([content], { type: mimeType });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);
    }, []);

    const handleExportDailySnapshots = useCallback(async () => {
        if (dailySnapshotExportingRef.current) return;
        if (snapshotExportRecords.length === 0) {
            alert('目前沒有可匯出的每日快照資料。');
            return;
        }
        const { start, end } = normalizedExportRange;
        if (!start || !end) {
            alert('請先選擇有效的匯出日期範圍。');
            return;
        }

        const format = snapshotExportFormat;
        const fileName = buildSnapshotExportFileName(format, start, end);
        dailySnapshotExportingRef.current = true;
        logHistoryEvent('stats_export_start', `type=daily_snapshots,format=${format},start=${start},end=${end},days=${snapshotExportRecords.length}`);
        try {
            let content = '';
            let mimeType = 'text/csv;charset=utf-8;';
            if (format === 'csv') {
                const header = [
                    '日期',
                    '單數',
                    '收入',
                    '變動成本',
                    '淨利',
                    '距離(km)',
                    '來源',
                    '建立時間',
                    '更新時間',
                ].join(',');
                const rows = snapshotExportRecords.map((snapshot) => ([
                    toCsvCell(snapshot.date),
                    Number(snapshot.orderCount || 0),
                    Number(snapshot.grossIncome || 0).toFixed(2),
                    Number(snapshot.variableCost || 0).toFixed(2),
                    Number(snapshot.netProfit || 0).toFixed(2),
                    Number(snapshot.distanceKm || 0).toFixed(2),
                    toCsvCell(snapshot.source || 'shift_reset_auto'),
                    toCsvCell(new Date(snapshot.createdAt || Date.now()).toISOString()),
                    toCsvCell(new Date(snapshot.updatedAt || Date.now()).toISOString()),
                ].join(',')));
                content = `\uFEFF${header}\n${rows.join('\n')}`;
                mimeType = 'text/csv;charset=utf-8;';
            } else {
                const payload = {
                    exportedAt: new Date().toISOString(),
                    range: { startDate: start, endDate: end },
                    summary: snapshotExportSummary,
                    records: snapshotExportRecords,
                };
                content = JSON.stringify(payload, null, 2);
                mimeType = 'application/json;charset=utf-8;';
            }

            if (isAndroidNative()) {
                try {
                    await CsvExport.exportCsv({
                        filename: fileName,
                        content,
                    });
                    alert(`每日快照已匯出，共 ${snapshotExportRecords.length} 筆。`);
                    logHistoryEvent('stats_export_end', `type=daily_snapshots,status=ok,format=${format},days=${snapshotExportRecords.length},target=native`);
                    return;
                } catch (error) {
                    console.error('Native daily snapshot export failed', error);
                    alert('原生匯出失敗，改用瀏覽器下載。');
                    logHistoryEvent('stats_export_end', `type=daily_snapshots,status=fallback_web,format=${format},error=${String(error || 'unknown')}`);
                }
            }

            triggerDownload(fileName, content, mimeType);
            alert(`每日快照已匯出，共 ${snapshotExportRecords.length} 筆。`);
            logHistoryEvent('stats_export_end', `type=daily_snapshots,status=ok,format=${format},days=${snapshotExportRecords.length},target=web`);
        } finally {
            dailySnapshotExportingRef.current = false;
        }
    }, [
        snapshotExportRecords,
        normalizedExportRange,
        snapshotExportFormat,
        buildSnapshotExportFileName,
        snapshotExportSummary,
        triggerDownload,
        logHistoryEvent,
    ]);

    return (
        <div className="page-content p-0">
            <div className="p-3 space-y-3">
                <Accordion
                    type="multiple"
                    value={statsOpenSections}
                    onValueChange={handleStatsSectionChange}
                    className="w-full space-y-3"
                >
                    <AccordionItem value="stats-settlement" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">日／週／月結算</AccordionTrigger>
                        <AccordionContent className="pt-2">
                            <Card>
                                <CardHeader className="space-y-3 p-4 pb-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <CardTitle className="text-base">累積戰績</CardTitle>
                                        <div className="flex items-center gap-1">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                className="h-8 w-8"
                                                aria-label="上一個結算區間"
                                                onClick={() => setSettlementAnchorDate((date) =>
                                                    shiftSettlementAnchorDate(date, settlementPeriod, -1)
                                                )}
                                            >
                                                <ChevronLeft className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                className="h-8 w-8"
                                                aria-label="下一個結算區間"
                                                disabled={!settlementRange || settlementRange.endDate >= todayDateKey}
                                                onClick={() => setSettlementAnchorDate((date) =>
                                                    shiftSettlementAnchorDate(date, settlementPeriod, 1)
                                                )}
                                            >
                                                <ChevronRight className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </div>
                                    <Select
                                        value={settlementPeriod}
                                        onValueChange={(value) => setSettlementPeriod(value as SettlementPeriod)}
                                    >
                                        <SelectTrigger aria-label="累積戰績結算期間" className="h-10 w-full rounded-lg text-sm font-bold">
                                            <SelectValue placeholder="選擇結算期間" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="day">日結</SelectItem>
                                            <SelectItem value="week">週結</SelectItem>
                                            <SelectItem value="month">月結</SelectItem>
                                            <SelectItem value="quarter">季結</SelectItem>
                                            <SelectItem value="year">年結</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </CardHeader>
                                <CardContent className="space-y-3 p-4 pt-2">
                                    <p className="text-center text-xs text-muted-foreground">
                                        {settlementRange
                                            ? settlementRange.startDate === settlementRange.endDate
                                                ? settlementRange.startDate
                                                : `${settlementRange.startDate} ～ ${settlementRange.endDate}`
                                            : '日期無效'}
                                        {settlementPeriod === 'week' ? '（週一至週日）' : ''}
                                    </p>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button
                                            type="button"
                                            variant={settlementAmountMode === 'gross' ? 'default' : 'outline'}
                                            className="h-9 rounded-lg text-xs font-bold"
                                            onClick={() => setSettlementAmountMode('gross')}
                                        >
                                            總收入
                                        </Button>
                                        <Button
                                            type="button"
                                            variant={settlementAmountMode === 'net' ? 'default' : 'outline'}
                                            className="h-9 rounded-lg text-xs font-bold"
                                            onClick={() => setSettlementAmountMode('net')}
                                        >
                                            淨收入
                                        </Button>
                                    </div>
                                    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-center">
                                        <Label className="text-xs">
                                            {settlementAmountMode === 'gross' ? '累積總收入' : '累積淨收入（扣變動成本）'}
                                        </Label>
                                        <p className="mt-1 text-3xl font-black tabular-nums text-primary">
                                            ${(settlementAmountMode === 'gross'
                                                ? settlementSummary.grossIncome
                                                : settlementSummary.netProfit).toFixed(2)}
                                        </p>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 text-center">
                                        <div className="rounded-lg bg-muted p-3">
                                            <Label className="text-xs">完成單數</Label>
                                            <p className="text-lg font-bold">{settlementSummary.orderCount}</p>
                                        </div>
                                        <div className="rounded-lg bg-muted p-3">
                                            <Label className="text-xs">變動成本</Label>
                                            <p className="text-lg font-bold text-destructive">
                                                ${settlementSummary.variableCost.toFixed(2)}
                                            </p>
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-muted-foreground">
                                        淨收入以總收入扣除變動成本估算；固定維護成本仍於月度戰績另計。
                                    </p>
                                </CardContent>
                            </Card>
                        </AccordionContent>
                    </AccordionItem>

                    <HistoryAnalyticsCard runs={displayedRuns} />

                    <AccordionItem value="stats-today" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">今日統計</AccordionTrigger>
                        <AccordionContent className="pt-2">
                            <Card>
                                <CardHeader className="p-4 pb-2">
                                    <CardTitle className="text-lg">今日戰績</CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-3 p-4 pt-0">
                                    <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-4 text-center">
                                        <p className="text-xs text-muted-foreground">今日淨利（扣變動成本）</p>
                                        <p className="mt-1 text-4xl font-black leading-none tabular-nums text-primary">
                                            ${todayNetProfit.toFixed(2)}
                                        </p>
                                        <p className="mt-2 text-xs text-muted-foreground tabular-nums">
                                            {todayOrderCount} 單 · 收入 ${todayTotalFee.toFixed(2)} · 變動成本 ${todayVariableCost.toFixed(2)}
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-muted-foreground">變動成本依 GPS 里程估算，僅供參考</p>
                                    </div>
                                    <div className="grid grid-cols-3 gap-2 text-center">
                                        <div className="rounded-lg border border-border/60 px-2 py-2.5">
                                            <p className="text-[11px] text-muted-foreground">今日工時</p>
                                            <p className="mt-0.5 text-base font-bold tabular-nums">{formatDurationText(todayWorkSeconds)}</p>
                                            {currentRunRideKm > 0 && <p className="text-[10px] text-muted-foreground">本趟 {currentRunRideKm.toFixed(1)} km</p>}
                                        </div>
                                        <div className="rounded-lg border border-border/60 px-2 py-2.5">
                                            <p className="text-[11px] text-muted-foreground">平均時薪</p>
                                            <p className="mt-0.5 text-base font-bold tabular-nums text-primary">{todayHourlyRate > 0 ? `$${todayHourlyRate.toFixed(0)}` : '--'}</p>
                                            <p className="text-[10px] text-muted-foreground">
                                                {todayMinutesPerOrder > 0 ? `平均每單 ${todayMinutesPerOrder.toFixed(0)} 分` : '尚無資料'}
                                            </p>
                                        </div>
                                        <div className="rounded-lg border border-border/60 px-2 py-2.5">
                                            <p className="text-[11px] text-muted-foreground">跑單時薪</p>
                                            <p className="mt-0.5 text-base font-bold tabular-nums">${deliveryHourly.toFixed(0)}</p>
                                        </div>
                                    </div>
                                    {onlineSeconds > 0 && (
                                        <div className="grid grid-cols-4 gap-2 rounded-lg bg-muted/50 px-2 py-2 text-center">
                                            <div>
                                                <p className="text-[10px] text-muted-foreground">上線</p>
                                                <p className="text-sm font-semibold tabular-nums">{formatDurationText(onlineSeconds)}</p>
                                            </div>
                                            <div>
                                                <p className="text-[10px] text-muted-foreground">閒置</p>
                                                <p className="text-sm font-semibold tabular-nums">{formatDurationText(idleSeconds)}</p>
                                            </div>
                                            <div>
                                                <p className="text-[10px] text-muted-foreground">毛時薪</p>
                                                <p className="text-sm font-semibold tabular-nums">${effectiveHourly.toFixed(0)}</p>
                                                <p className="text-[10px] text-muted-foreground">淨 ${netHourly.toFixed(0)}</p>
                                            </div>
                                            <div>
                                                <p className="text-[10px] text-muted-foreground">閒置率</p>
                                                <p className="text-sm font-semibold tabular-nums">{idleRate.toFixed(0)}%</p>
                                            </div>
                                        </div>
                                    )}
                                </CardContent>
                            </Card>
                        </AccordionContent>
                    </AccordionItem>

                    <AccordionItem value="stats-month" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">月份總覽</AccordionTrigger>
                        <AccordionContent className="pt-2">
                            <Card>
                                <CardHeader className="p-4 pb-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <CardTitle className="text-base">月度戰績</CardTitle>
                                        <Select value={selectedMonthKey} onValueChange={setSelectedMonthKey}>
                                            <SelectTrigger className="h-8 w-[128px] text-xs">
                                                <SelectValue placeholder="選擇月份" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {availableMonthKeys.map((monthKey) => (
                                                    <SelectItem key={monthKey} value={monthKey} className="text-xs">
                                                        {monthKey}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </CardHeader>
                                <CardContent className="grid grid-cols-2 gap-3 p-4 pt-0">
                                    <div className="rounded-lg bg-muted p-3 text-center">
                                        <Label className="text-xs">月收入</Label>
                                        <p className="text-xl font-bold">${monthTotalFee.toFixed(2)}</p>
                                    </div>
                                    <div className="rounded-lg bg-muted p-3 text-center">
                                        <Label className="text-xs">月變動成本</Label>
                                        <p className="text-xl font-bold text-destructive">${monthVariableCost.toFixed(2)}</p>
                                    </div>
                                    <div className="rounded-lg bg-muted p-3 text-center">
                                        <Label className="text-xs">月維護成本</Label>
                                        <p className="text-xl font-bold text-destructive">${monthMaintenanceCost.toFixed(2)}</p>
                                    </div>
                                    <div className="rounded-lg bg-muted p-3 text-center">
                                        <Label className="text-xs">月淨利</Label>
                                        <p className="text-xl font-bold text-primary">${monthNetProfit.toFixed(2)}</p>
                                    </div>
                                    <div className="col-span-2 space-y-2 rounded-lg border border-dashed bg-background p-3">
                                        <div className="flex items-center justify-between gap-3">
                                            <Label className="text-xs font-semibold">本月維護成本</Label>
                                            <span className="text-[11px] text-muted-foreground">{selectedMonthKey}</span>
                                        </div>
                                        <Input
                                            type="tel"
                                            inputMode="numeric"
                                            className="h-9 text-sm"
                                            value={String(monthMaintenanceCost)}
                                            onChange={(e) => {
                                                const parsed = Number(e.target.value.replace(/[^0-9]/g, '')) || 0;
                                                setMonthlyMaintenanceCost(selectedMonthKey, parsed);
                                            }}
                                            placeholder="輸入本月維護成本"
                                        />
                                        <p className="text-[11px] text-muted-foreground">
                                            快照累計 {monthSnapshotSummary.orderCount} 單 / {monthSnapshotSummary.distanceKm.toFixed(1)} km
                                        </p>
                                    </div>
                                </CardContent>
                            </Card>
                        </AccordionContent>
                    </AccordionItem>

                    <AccordionItem value="stats-daily" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">每日快照（瀏覽 / 匯出）</AccordionTrigger>
                        <AccordionContent className="pt-2">
                            <Card>
                                <CardHeader className="p-4 pb-2">
                                    <CardTitle className="text-base">每日快照</CardTitle>
                                    <CardDescription className="text-xs">可依日期瀏覽，或匯出指定區間的每日資料。</CardDescription>
                                </CardHeader>
                                <CardContent className="p-4 pt-0">
                                    <Tabs value={dailySnapshotTab} onValueChange={(value) => setDailySnapshotTab(value as 'browse' | 'export')} className="w-full">
                                        <TabsList className="grid h-10 w-full grid-cols-2">
                                            <TabsTrigger value="browse">瀏覽</TabsTrigger>
                                            <TabsTrigger value="export">匯出</TabsTrigger>
                                        </TabsList>
                                        <TabsContent value="browse" className="mt-3 space-y-3">
                                            <div className="grid grid-cols-2 gap-2">
                                                <Button type="button" variant={dailyBrowseMode === 'day' ? 'default' : 'outline'} className="h-10 text-sm" onClick={() => setDailyBrowseMode('day')}>
                                                    按日瀏覽
                                                </Button>
                                                <Button type="button" variant={dailyBrowseMode === 'month' ? 'default' : 'outline'} className="h-10 text-sm" onClick={() => setDailyBrowseMode('month')}>
                                                    按月瀏覽
                                                </Button>
                                            </div>
                                            {dailyBrowseMode === 'day' ? (
                                                <div className="space-y-2">
                                                    <Input type="date" className="h-10 text-sm" value={browseDateFilter} onChange={(e) => setBrowseDateFilter(e.target.value)} />
                                                    {dayBrowseRecords.length === 0 ? (
                                                        <p className="text-xs text-muted-foreground">這個日期沒有每日快照資料。</p>
                                                    ) : (
                                                        <Accordion type="multiple" className="w-full">
                                                            {dayBrowseRecords.map((snapshot) => (
                                                                <AccordionItem key={snapshot.id} value={snapshot.id} className="rounded-lg border bg-muted/20 px-2">
                                                                    <AccordionTrigger className="py-2 text-xs hover:no-underline">
                                                                        <div className="flex w-full items-center justify-between gap-2 text-left">
                                                                            <span className="font-semibold">{snapshot.date}</span>
                                                                            <span className="text-muted-foreground">{snapshot.orderCount} 單 / 淨利 ${snapshot.netProfit.toFixed(2)}</span>
                                                                        </div>
                                                                    </AccordionTrigger>
                                                                    <AccordionContent className="space-y-1 pb-2 text-xs text-muted-foreground">
                                                                        <p>收入 ${snapshot.grossIncome.toFixed(2)} / 成本 ${snapshot.variableCost.toFixed(2)} / 距離 {snapshot.distanceKm.toFixed(2)} km</p>
                                                                        <p>來源：{snapshot.source === 'manual' ? '手動建立' : '交班自動快照'}</p>
                                                                        <p>建立：{new Date(snapshot.createdAt).toLocaleString()} / 更新：{new Date(snapshot.updatedAt).toLocaleString()}</p>
                                                                    </AccordionContent>
                                                                </AccordionItem>
                                                            ))}
                                                        </Accordion>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="space-y-2">
                                                    <Select value={browseMonthFilter} onValueChange={setBrowseMonthFilter}>
                                                        <SelectTrigger className="h-10 text-sm">
                                                            <SelectValue placeholder="選擇月份" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {snapshotMonthKeys.map((monthKey) => (
                                                                <SelectItem value={monthKey} key={monthKey} className="text-xs">
                                                                    {monthKey}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    {monthBrowseRecords.length === 0 ? (
                                                        <p className="text-xs text-muted-foreground">目前沒有這個月份的快照資料。</p>
                                                    ) : (
                                                        <Accordion type="multiple" className="w-full">
                                                            {monthBrowseRecords.map((group) => (
                                                                <AccordionItem key={group.monthKey} value={group.monthKey} className="rounded-lg border bg-muted/20 px-2">
                                                                    <AccordionTrigger className="py-2 text-xs hover:no-underline">
                                                                        <div className="flex w-full items-center justify-between gap-2 text-left">
                                                                            <span className="font-semibold">{group.monthKey}</span>
                                                                            <span className="text-muted-foreground">{group.items.length} 天 / 淨利 ${group.summary.netProfit.toFixed(2)}</span>
                                                                        </div>
                                                                    </AccordionTrigger>
                                                                    <AccordionContent className="space-y-1 pb-2 text-xs text-muted-foreground">
                                                                        <p>總單數 {group.summary.orderCount} 單 / 收入 ${group.summary.grossIncome.toFixed(2)} / 成本 ${group.summary.variableCost.toFixed(2)}</p>
                                                                        <p>距離 {group.summary.distanceKm.toFixed(2)} km</p>
                                                                    </AccordionContent>
                                                                </AccordionItem>
                                                            ))}
                                                        </Accordion>
                                                    )}
                                                </div>
                                            )}
                                        </TabsContent>
                                        <TabsContent value="export" className="mt-3 space-y-3">
                                            <div className="grid grid-cols-2 gap-2">
                                                <div className="space-y-1">
                                                    <Label className="text-xs">起始日期</Label>
                                                    <Input
                                                        type="date"
                                                        className="h-10 text-sm"
                                                        value={exportStartDate}
                                                        min={snapshotDateBounds.min || undefined}
                                                        max={snapshotDateBounds.max || undefined}
                                                        onChange={(e) => setExportStartDate(e.target.value)}
                                                    />
                                                </div>
                                                <div className="space-y-1">
                                                    <Label className="text-xs">結束日期</Label>
                                                    <Input
                                                        type="date"
                                                        className="h-10 text-sm"
                                                        value={exportEndDate}
                                                        min={snapshotDateBounds.min || undefined}
                                                        max={snapshotDateBounds.max || undefined}
                                                        onChange={(e) => setExportEndDate(e.target.value)}
                                                    />
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <Button type="button" variant={snapshotExportFormat === 'csv' ? 'default' : 'outline'} className="h-10 text-sm" onClick={() => setSnapshotExportFormat('csv')}>
                                                    CSV
                                                </Button>
                                                <Button type="button" variant={snapshotExportFormat === 'json' ? 'default' : 'outline'} className="h-10 text-sm" onClick={() => setSnapshotExportFormat('json')}>
                                                    JSON
                                                </Button>
                                            </div>
                                            <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
                                                <p>天數：{snapshotExportSummary.days}</p>
                                                <p>單數：{snapshotExportSummary.orderCount} 單</p>
                                                <p>收入：${snapshotExportSummary.grossIncome.toFixed(2)} / 成本：${snapshotExportSummary.variableCost.toFixed(2)}</p>
                                                <p>淨利：${snapshotExportSummary.netProfit.toFixed(2)} / 距離：{snapshotExportSummary.distanceKm.toFixed(2)} km</p>
                                            </div>
                                            <Button
                                                type="button"
                                                className="h-11 w-full font-bold"
                                                onClick={handleExportDailySnapshots}
                                                disabled={snapshotExportRecords.length === 0 || dailySnapshotExportingRef.current}
                                            >
                                                <FileDown className="mr-2 h-4 w-4" />
                                                匯出每日快照（{snapshotExportFormat.toUpperCase()}）
                                            </Button>
                                        </TabsContent>
                                    </Tabs>
                                </CardContent>
                            </Card>
                        </AccordionContent>
                    </AccordionItem>

                    <AccordionItem value="stats-cost" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">成本 / 接單率</AccordionTrigger>
                        <AccordionContent className="space-y-3 pt-2">
                            {takeRateEnabled && (
                                <Card>
                                    <CardContent className="grid grid-cols-2 gap-2 p-3">
                                        <div className="rounded-lg bg-muted p-3 text-center">
                                            <Label className="text-xs">今日接單率</Label>
                                            <p className="text-xl font-bold">{takeRatePercent.toFixed(0)}%</p>
                                            <p className="text-[11px] text-muted-foreground">{acceptedOfferCount}/{appearedOfferCount || 0}</p>
                                        </div>
                                        <div className="rounded-lg bg-muted p-3 text-center">
                                            <Label className="text-xs">最近 10 筆接單率</Label>
                                            <p className="text-xl font-bold">{recentTakeRatePercent.toFixed(0)}%</p>
                                            <p className="text-[11px] text-muted-foreground">{recentAcceptedOfferCount}/{recentAppearedOfferCount || 0}</p>
                                        </div>
                                    </CardContent>
                                </Card>
                            )}
                        </AccordionContent>
                    </AccordionItem>

                    <AccordionItem value="stats-history" className="rounded-xl border border-border/70 bg-card/20 px-3">
                        <AccordionTrigger className="py-2 text-sm font-semibold hover:no-underline">歷史紀錄 / 操作</AccordionTrigger>
                        <AccordionContent className="space-y-3 pt-2">
                            <div className="grid grid-cols-2 gap-2">
                                <Button variant="secondary" onClick={handleExportCSV}><FileDown className="mr-2 h-4 w-4" />匯出 CSV</Button>
                                <Button
                                    variant="destructive"
                                    onClick={() => {
                                        if (typeof window !== 'undefined' && !window.confirm('確定開啟新班？過往日期將自動歸檔，並歸零本班暫存計數。')) {
                                            return;
                                        }
                                        handleNewShift();
                                    }}
                                >
                                    <RotateCcw className="mr-2 h-4 w-4" />開啟新班
                                </Button>
                            </div>
                            {(handleExportBackupJson || handleImportBackupJson) && (
                                <div className="grid grid-cols-2 gap-2">
                                    {handleExportBackupJson && (
                                        <Button variant="outline" onClick={handleExportBackupJson}>
                                            <FileDown className="mr-2 h-4 w-4" />完整備份 JSON
                                        </Button>
                                    )}
                                    {handleImportBackupJson && (
                                        <>
                                            <input
                                                ref={backupFileInputRef}
                                                type="file"
                                                accept=".json,application/json"
                                                className="hidden"
                                                onChange={(event) => {
                                                    const file = event.target.files?.[0];
                                                    event.target.value = '';
                                                    if (!file) return;
                                                    const reader = new FileReader();
                                                    reader.onload = () => {
                                                        const text = typeof reader.result === 'string' ? reader.result : '';
                                                        const result = handleImportBackupJson(text);
                                                        if (typeof window !== 'undefined') window.alert(result.message);
                                                    };
                                                    reader.onerror = () => {
                                                        if (typeof window !== 'undefined') window.alert('讀取備份檔案失敗。');
                                                    };
                                                    reader.readAsText(file, 'utf-8');
                                                }}
                                            />
                                            <Button variant="outline" onClick={() => backupFileInputRef.current?.click()}>
                                                <Upload className="mr-2 h-4 w-4" />匯入還原
                                            </Button>
                                        </>
                                    )}
                                </div>
                            )}
                            <Button
                                variant="outline"
                                className="w-full border-destructive/40 text-destructive hover:text-destructive"
                                onClick={() => {
                                    if (typeof window !== 'undefined' && !window.confirm('確定清除全部歷史戰績？此動作無法復原，建議先匯出完整備份 JSON。')) {
                                        return;
                                    }
                                    handleClearPerformance();
                                }}
                            >
                                <Trash2 className="mr-2 h-4 w-4" />
                                清除所有統計
                            </Button>
                            {/* 每日歸檔查詢：預設顯示今天（台北時區），可切換查歷史單日或整月 */}
                            <div className="space-y-2 rounded-xl border border-border/60 bg-background/50 p-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="grid grid-cols-2 gap-1">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={historyScope === 'day' ? 'default' : 'outline'}
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setHistoryScope('day')}
                                        >
                                            按日查看
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={historyScope === 'month' ? 'default' : 'outline'}
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setHistoryScope('month')}
                                        >
                                            按月查看
                                        </Button>
                                    </div>
                                    {historyScope === 'day' ? (
                                        <Select value={selectedDateKey} onValueChange={setSelectedDateKey}>
                                            <SelectTrigger className="h-8 w-[142px] text-xs">
                                                <SelectValue placeholder="選擇日期" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {availableDateKeys.map((dateKey) => (
                                                    <SelectItem key={dateKey} value={dateKey} className="text-xs">
                                                        {dateKey === todayDateKey ? `${dateKey}（今日）` : dateKey}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    ) : (
                                        <span className="text-xs font-semibold text-muted-foreground">{selectedMonthKey}</span>
                                    )}
                                </div>
                                {historyScope === 'day' && (
                                    <p className="text-[11px] text-muted-foreground">
                                        {selectedDateKey}：{selectedDaySummary.orderCount} 單 · ${selectedDaySummary.grossIncome.toFixed(2)} · 工時 {formatDurationText(selectedDaySummary.serviceSeconds)}
                                        {selectedDaySummary.avgHourly > 0 ? ` · 時薪 $${selectedDaySummary.avgHourly.toFixed(0)}/時` : ''}
                                    </p>
                                )}
                            </div>
                            <div className="history-list px-1">
                                {displayedRuns.length === 0 ? (
                                    <div className="py-10 text-center text-muted-foreground">目前沒有紀錄</div>
                                ) : (
                                    <Accordion type="multiple" className="w-full">
                                        {displayedRuns.map((run: any) => (
                                            <AccordionItem value={run.id} key={run.id}>
                                                <AccordionTrigger className="p-3 text-sm hover:no-underline">
                                                    <div className="grid w-full grid-cols-4 items-center gap-2 text-left">
                                                        <div className="flex flex-col">
                                                            <span className="font-semibold">{run.time}</span>
                                                            <span className="text-xs text-muted-foreground">
                                                                {(() => {
                                                                    // 顯示歸檔日期（台北時區 YYYY-MM-DD）；推不出日期就留空，不假裝是今天。
                                                                    return runDateKey(run);
                                                                })()}
                                                            </span>
                                                        </div>
                                                        <div className="text-center font-mono text-sm">{run.orderCount} 單</div>
                                                        <div className="text-center font-mono text-base font-semibold text-primary">${Number(run.fee || 0).toFixed(2)}</div>
                                                        <div className="text-right font-mono text-sm">${(run.cpm || 0).toFixed(1)}/分</div>
                                                    </div>
                                                </AccordionTrigger>
                                                <AccordionContent className="px-2 pb-2">
                                                    {run.breakdown && run.breakdown.length > 0 ? (
                                                        <div className="rounded-md bg-muted/50 px-2 py-2">
                                                            <h4 className="mb-2 text-center text-xs font-semibold text-muted-foreground">訂單拆分</h4>
                                                            <div className="space-y-1">
                                                                {run.breakdown.map((order: any, index: number) => (
                                                                    <div key={index} className="rounded bg-background p-1 text-xs">
                                                                        <div className="grid grid-cols-4 items-center">
                                                                            <div className="font-semibold">第 {index + 1} 單</div>
                                                                            <div className="text-center">${Number(order.fee || 0).toFixed(2)}</div>
                                                                            <div className="text-center">{Math.floor(order.duration / 60)} 分 {Math.floor(order.duration % 60)} 秒</div>
                                                                            <div className="text-right font-semibold">${Number(order.cpm || 0).toFixed(1)}/分</div>
                                                                        </div>
                                                                        <div className="mt-0.5 grid grid-cols-4 items-center text-[10px] text-muted-foreground">
                                                                            <div>對帳</div>
                                                                            <div className="text-center">服務 {order.serviceMinutes ?? Math.round(Number(order.duration || 0) / 60)} 分</div>
                                                                            <div className="text-center">下限 ${Number(order.legalMinimum ?? 0).toFixed(2)}</div>
                                                                            <div className={`text-right ${Number(order.shortfall || 0) > 0 ? ' text-destructive' : 'text-muted-foreground'}`}>
                                                                                {Number(order.shortfall || 0) > 0 ? `少 $${Number(order.shortfall).toFixed(2)}` : '已達標'}
                                                                            </div>
                                                                        <div className="mt-0.5 text-[10px] text-muted-foreground">接單 {order.acceptedAt ? formatReconTimestamp(order.acceptedAt).slice(11) : "--"} 完成 {order.completedAt ? formatReconTimestamp(order.completedAt).slice(11) : "--"}</div>
                                                                        </div>
                                                                        {editingOrderKey === `${run.id}#${index}` ? (
                                                                            <div className="mt-1 flex items-center gap-1">
                                                                                <CentsInput
                                                                                    inputMode="numeric"
                                                                                    className="h-7 text-xs"
                                                                                    value={editOrderFee}
                                                                                    onValueChange={setEditOrderFee}
                                                                                    placeholder="正確金額"
                                                                                />
                                                                                <Button
                                                                                    size="sm"
                                                                                    className="h-7 px-2 text-[11px]"
                                                                                    onClick={() => {
                                                                                        handleUpdateOrderFee(run.id, index, Number(editOrderFee));
                                                                                        setEditingOrderKey(null);
                                                                                    }}
                                                                                >
                                                                                    儲存
                                                                                </Button>
                                                                                <Button
                                                                                    size="sm"
                                                                                    variant="outline"
                                                                                    className="h-7 px-2 text-[11px]"
                                                                                    onClick={() => setEditingOrderKey(null)}
                                                                                >
                                                                                    取消
                                                                                </Button>
                                                                            </div>
                                                                        ) : (
                                                                            <button
                                                                                type="button"
                                                                                className="mt-1 text-[10px] font-semibold text-primary underline"
                                                                                onClick={() => {
                                                                                    setEditingOrderKey(`${run.id}#${index}`);
                                                                                    setEditOrderFee(String(Number(order.fee || 0).toFixed(2)));
                                                                                }}
                                                                            >
                                                                                修正金額
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="px-4 py-2 text-center text-xs text-muted-foreground">此筆紀錄沒有訂單拆分。</div>
                                                    )}
                                                    <div className="mt-2 px-2 text-xs text-muted-foreground">
                                                        車輛 {getVehicleDisplayName(vehicleMap.get((run as any)?.vehicleId as VehicleId)) || (run as any)?.vehicleId || '--'}
                                                        {' / '}
                                                        時薪 {(run as any)?.duration > 0
                                                            ? `$${(Number((run as any).fee || 0) / (Number((run as any).duration) / 3600)).toFixed(0)}/時`
                                                            : '--'}
                                                        {' / '}
                                                        平均每單 {Number((run as any)?.orderCount || 0) > 0 && Number((run as any)?.duration || 0) > 0
                                                            ? `${Math.round(Number((run as any).duration) / 60 / Number((run as any).orderCount))} 分`
                                                            : '--'}
                                                    </div>
                                                    {((run as any)?.platformPaid !== undefined || (run as any)?.payoutAdjustment !== undefined || (run as any)?.tipAmount > 0 || (run as any)?.bonusFee > 0) && (
                                                        <div className="mt-1 px-2 text-xs text-muted-foreground">
                                                            平台實付 {(run as any)?.platformPaid !== undefined ? `$${Number((run as any).platformPaid).toFixed(2)}` : '--'}
                                                            {' / '}
                                                            補差 ${Number((run as any)?.payoutAdjustment || 0).toFixed(2)}
                                                            {(run as any)?.tipAmount > 0 ? ` / 小費 $${Number((run as any).tipAmount).toFixed(2)}` : ''}
                                                            {(run as any)?.bonusFee > 0 ? ` / 獎金 $${Number((run as any).bonusFee).toFixed(2)}` : ''}
                                                        </div>
                                                    )}
                                                    {/* 修正各單金額：一次改完這一趟的每一單（不必找小連結） */}
                                                    {feePanelRunId === run.id && Array.isArray(run.breakdown) && run.breakdown.length > 0 ? (
                                                        <div className="mt-3 space-y-2 rounded-xl border border-primary/40 bg-background p-3">
                                                            <p className="text-xs font-bold">修正各單金額</p>
                                                            <p className="text-[11px] text-muted-foreground">
                                                                改完按「儲存全部」，整趟收入與統計會一起重算。
                                                            </p>
                                                            <div className="space-y-1.5">
                                                                {run.breakdown.map((order: any, index: number) => (
                                                                    <div key={index} className="flex items-center gap-2">
                                                                        <span className="w-14 shrink-0 text-[11px] font-semibold">第 {index + 1} 單</span>
                                                                        <CentsInput
                                                                            inputMode="numeric"
                                                                            className="h-8 text-xs"
                                                                            value={feePanelDraft[index] ?? String(Number(order.fee || 0).toFixed(2))}
                                                                            onValueChange={(value) =>
                                                                                setFeePanelDraft((prev) => ({
                                                                                    ...prev,
                                                                                    [index]: value,
                                                                                }))
                                                                            }
                                                                        />
                                                                    </div>
                                                                ))}
                                                            </div>
                                                            <div className="flex justify-end gap-2">
                                                                <Button variant="outline" size="sm" onClick={() => setFeePanelRunId(null)}>取消</Button>
                                                                <Button
                                                                    size="sm"
                                                                    onClick={() => {
                                                                        const patch: Record<number, number> = {};
                                                                        run.breakdown.forEach((order: any, index: number) => {
                                                                            const raw = feePanelDraft[index];
                                                                            if (raw === undefined) return;
                                                                            const next = Number(raw);
                                                                            if (!Number.isFinite(next)) return;
                                                                            if (Math.abs(next - Number(order.fee || 0)) > 0.001) patch[index] = next;
                                                                        });
                                                                        if (Object.keys(patch).length > 0) {
                                                                            handleUpdateOrdersFee(run.id, patch);
                                                                        }
                                                                        setFeePanelRunId(null);
                                                                        setFeePanelDraft({});
                                                                    }}
                                                                >
                                                                    儲存全部
                                                                </Button>
                                                            </div>
                                                        </div>
                                                    ) : null}
                                                    {editingRunId === run.id ? (
                                                        <div className="mt-3 space-y-2 rounded-xl border border-border bg-background p-3">
                                                            <div className="grid grid-cols-3 gap-2">
                                                                <div className="space-y-1">
                                                                    <Label className="text-[11px] text-muted-foreground">收入</Label>
                                                                    <CentsInput inputMode="numeric" value={editFee} onValueChange={setEditFee} />
                                                                </div>
                                                                <div className="space-y-1">
                                                                    <Label className="text-[11px] text-muted-foreground">工時（分）</Label>
                                                                    <Input inputMode="decimal" value={editMinutes} onChange={(event) => setEditMinutes(normalizeEditNumber(event.target.value))} />
                                                                </div>
                                                                <div className="space-y-1">
                                                                    <Label className="text-[11px] text-muted-foreground">平台實付</Label>
                                                                    <CentsInput inputMode="numeric" value={editPaid} onValueChange={setEditPaid} />
                                                                </div>
                                                            </div>
                                                            <div className="flex justify-end gap-2">
                                                                <Button variant="outline" size="sm" onClick={() => setEditingRunId(null)}>取消</Button>
                                                                <Button
                                                                    size="sm"
                                                                    onClick={() => {
                                                                        const minutes = Number(editMinutes);
                                                                        handleUpdateRun(run.id, {
                                                                            fee: editFee === '' ? undefined : Number(editFee),
                                                                            durationSeconds: Number.isFinite(minutes) ? Math.round(minutes * 60) : undefined,
                                                                            platformPaid: editPaid === '' ? undefined : Number(editPaid),
                                                                        });
                                                                        setEditingRunId(null);
                                                                    }}
                                                                >
                                                                    儲存
                                                                </Button>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                    <div className="mt-3 flex justify-end gap-2">
                                                        <Button
                                                            variant="default"
                                                            size="sm"
                                                            onClick={() => {
                                                                setFeePanelRunId(run.id);
                                                                setFeePanelDraft({});
                                                            }}
                                                        >
                                                            修正各單金額
                                                        </Button>
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => {
                                                                setEditingRunId(run.id);
                                                                setEditFee(String(Number((run as any)?.fee || 0).toFixed(2)));
                                                                setEditMinutes(String(Math.round(Number((run as any)?.duration || 0) / 60)));
                                                                setEditPaid((run as any)?.platformPaid !== undefined ? Number((run as any).platformPaid).toFixed(2) : '');
                                                            }}
                                                        >
                                                            <Pencil className="mr-2 h-4 w-4" />
                                                            編輯紀錄
                                                        </Button>
                                                        <Button
                                                            variant="destructive"
                                                            size="sm"
                                                            onClick={() => {
                                                                if (typeof window !== 'undefined' && !window.confirm('確定刪除這筆紀錄？此動作無法復原。')) {
                                                                    return;
                                                                }
                                                                handleDeleteRun(run.id);
                                                            }}
                                                        >
                                                            <Trash2 className="mr-2 h-4 w-4" />
                                                            刪除紀錄
                                                        </Button>
                                                    </div>
                                                    )}
                                                </AccordionContent>
                                            </AccordionItem>
                                        ))}
                                    </Accordion>
                                )}
                            </div>
                        </AccordionContent>
                    </AccordionItem>
                </Accordion>
            </div>
        </div>
    );
};