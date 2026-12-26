'use client';

import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Eraser, Rocket, X } from 'lucide-react';
import { CentsInput } from '@/features/delivery/main/components/CentsInput';
import { describeEstimateSource, type EstimateSource } from '@/features/delivery/main/lib/estimate-source';
import type { TipInference } from '@/features/delivery/main/lib/tip-inference';
interface IdleEvalConfig {
    title: string;
    subtitle: string;
    textColor: string;
    bgColor: string;
}

export interface IdlePanelProps {
    /** 報酬明細（可收合）由 page 以 children 傳入。 */
    children?: React.ReactNode;
    vehicleName: string;
    dayOrders: number;
    dayTotal: number;
    batchCount: number;
    handleBatchCountChange: (value: string) => void;
    feeInput: string;
    setFeeInput: React.Dispatch<React.SetStateAction<string>>;
    /**
     * 「末兩位為分」開啟時的即時提示（例：= $45.00）。
     * 為什麼要有：打 4500 代表 45.00 元，若不提示很容易誤以為是 4500 元。
     */
    feeHint?: string;
    /** 解析後的金額（元）；沒給就用 Number(feeInput) 的舊行為。 */
    feeValue?: number;
    /** 常用金額快捷（元，由小到大）；由 page 依本機歷史統計後傳入。 */
    feePresets?: number[];
    /** 小費反推結果（輸入金額 − 分鐘階梯，見 lib/tip-inference）。 */
    tipInference?: TipInference | null;
    /** 使用者確認小費後寫回 tipInput（0＝清空）。 */
    onApplyTip?: (tip: number) => void;
    estTimeInput: string;
    setEstTimeInput: (value: string) => void;
    /**
     * 這分鐘數是「平台寫的」還是「歷史推的」還是「自己改的」。
     * 三者在算單面的可信度完全不同：把歷史推論當成平台時間看，會做出錯誤接單判斷，
     * 所以一定要在輸入框旁邊明講，不能只有存在 state 裡。
     */
    estTimeSource?: EstimateSource;
    /** 點擊估時來源膠囊：在「平台時間／手動設定」間切換，明確區分真實平台 ETA 與經驗覆寫。 */
    onToggleEstTimeSource?: () => void;
    lowFeeWarning: boolean;
    evalConfig: IdleEvalConfig;
    /** 報價 ÷ 預估分鐘（未填時間為 0）。 */
    perMinute: number;
    /** perMinute × 60。 */
    perHour: number;
    /** 例：「法定下限 $90 · 已達標」。 */
    legalSummary: string;
    /** 目標每分鐘收入（元/分）：取代專法下已失效的「倍率」欄。 */
    targetPerMinute: number;
    setTargetPerMinute: React.Dispatch<React.SetStateAction<number>>;
    /** 專法法定每分鐘地板（4.0833）；目標低於它要標紅。 */
    legalPerMinute: number;
    /** 本趟法定下限（元）；null 表示還沒填預估時間。 */
    legalMinimum: number | null;
    /** 低於法定下限的差額（0 表示已達標）。 */
    legalShortfall: number;
    onStart: () => void;
    onClear: () => void;
}

/**
 * 算單頁（一頁式）— 2026-11-16 使用者要求。
 *
 * 一屏完成「金額 → 時間 → 單數 → 開始」，其餘收起來：
 * - 留：金額、預估分鐘、1/2/3 單、每小時／每分鐘、法定下限狀態、評級、開始鈕
 * - 收（報酬明細）：小費、獎金、逐單服務時間、平台公式、差額、黑名單檢查
 * - 移（設定／戰績）：車輛與月費、倍率基準、里程與 GPS
 */
export const IdlePanel = ({
    children,
    vehicleName,
    dayOrders,
    dayTotal,
    batchCount,
    handleBatchCountChange,
    feeInput,
    setFeeInput,
    feeHint,
    feeValue,
    feePresets,
    tipInference,
    onApplyTip,
    estTimeInput,
    setEstTimeInput,
    estTimeSource,
    onToggleEstTimeSource,
    lowFeeWarning,
    evalConfig,
    perMinute,
    perHour,
    legalSummary,
    targetPerMinute,
    setTargetPerMinute,
    legalPerMinute,
    legalMinimum,
    legalShortfall,
    onStart,
    onClear,
}: IdlePanelProps) => {
    // feeValue 由 page 以「末兩位為分」規則解析後傳入；沒有就沿用舊行為。
    const parsedFee = typeof feeValue === 'number' && Number.isFinite(feeValue) ? feeValue : Number(feeInput || 0);
    const hasQuote = parsedFee > 0;
    const hasMinutes = Number(estTimeInput || 0) > 0;

    /** 輸入框保留使用者打字的原樣（允許「4.」這種中間狀態），數值另外夾在 0.5–99。 */
    const [targetDraft, setTargetDraft] = React.useState(() => String(targetPerMinute));
    const handleTargetChange = (raw: string) => {
        const cleaned = raw.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 5);
        setTargetDraft(cleaned);
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 99) setTargetPerMinute(parsed);
    };

    /*
     * targetDraft 原本只在 mount 初始化一次，外部 targetPerMinute 變動（例如讀回上一筆設定、
     * 或別處改成預設值）時輸入框就會顯示舊值、跟實際採用的值不一致。
     * 用「數值不同」比較而非直接覆寫，才不會把使用者打到一半的「4.」洗掉；
     * 空字串是使用者清空的中間態，一樣不主動蓋回去。
     */
    React.useEffect(() => {
        if (targetDraft !== '' && Number(targetDraft) !== targetPerMinute) {
            setTargetDraft(String(targetPerMinute));
        }
    }, [targetPerMinute, targetDraft]);

    const targetBelowFloor = targetPerMinute < legalPerMinute;
    const gap = perMinute - targetPerMinute;
    const allowedMinutes = targetPerMinute > 0 ? parsedFee / targetPerMinute : 0;

    return (
        <div className="flex min-h-full flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-muted-foreground">
                <span>
                    今日 <b className="text-foreground">{dayOrders}</b> 單 · <b className="text-foreground">${dayTotal.toFixed(0)}</b>
                </span>
                <span className="truncate">{vehicleName}</span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-input/70 bg-card/85 px-2.5 py-1.5">
                <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-muted-foreground">目標</span>
                    <Input
                        type="tel"
                        inputMode="decimal"
                        aria-label="目標每分鐘收入（元/分）"
                        className="h-7 w-14 rounded-lg border-input bg-background px-1 text-center text-sm font-black shadow-none"
                        value={targetDraft}
                        onChange={(event) => handleTargetChange(event.target.value)}
                    />
                    <span className="text-[11px] font-semibold text-muted-foreground">元/分</span>
                </div>
                <div className="min-w-0 text-right text-[11px] font-bold leading-tight">
                    {targetBelowFloor && (
                        <div className="text-[10px] font-black text-destructive">低於法定 {legalPerMinute.toFixed(2)}</div>
                    )}
                    {hasQuote && hasMinutes ? (
                        <div>
                            <span className={gap >= 0 ? 'text-foreground' : 'text-destructive'}>{perMinute.toFixed(2)} 元/分</span>
                            <span className="mx-1 text-muted-foreground">·</span>
                            <span className={gap >= 0 ? 'text-foreground' : 'text-destructive'}>{allowedMinutes.toFixed(1)} 分內</span>
                            {gap < 0 && <span className="ml-1 text-destructive">差 {Math.abs(gap).toFixed(2)}</span>}
                        </div>
                    ) : (
                        <span className="text-muted-foreground">{hasQuote ? '待填預估分鐘' : '待輸入金額'}</span>
                    )}
                </div>
            </div>

            <Card className="border-primary/20 bg-card/95 shadow-[0_16px_36px_rgba(15,23,42,0.10)]">
                <CardContent className="space-y-2 p-2.5">
                    {/*
                      金額與「預估分鐘」改成並排兩個獨立區塊。
                      舊版把預估欄絕對定位疊在金額輸入上，實測點它完全無法聚焦
                      （dumpsys input_method mInputShown=false）→ 分鐘永遠填不進去、
                      法定下限一直算成 45 元地板。並排後兩個欄位各自可點。
                    */}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-2xl font-black text-foreground/60">$</span>
                            <CentsInput
                                id="fee-input"
                                type="tel"
                                inputMode="numeric"
                                className="h-14 rounded-[1.15rem] border-input bg-background pl-9 pr-11 text-[1.9rem] font-black tracking-tight shadow-none outdoor-boost outdoor-kpi"
                                value={feeInput}
                                onValueChange={setFeeInput}
                                placeholder="金額"
                                autoFocus
                            />
                            {feeInput ? (
                                <button
                                    type="button"
                                    aria-label="清空金額"
                                    onClick={() => setFeeInput('')}
                                    className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-foreground/50 transition-colors hover:bg-destructive/15 hover:text-destructive"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            ) : null}
                        </div>
                        <div className="flex h-14 shrink-0 items-center gap-1 rounded-[1.15rem] border border-input bg-background px-2">
                            <Label htmlFor="est-minutes" className="text-[10px] font-semibold text-muted-foreground">預估</Label>
                            <Input
                                id="est-minutes"
                                type="tel"
                                inputMode="numeric"
                                className="h-11 w-16 rounded-lg border-input bg-background px-0 text-center text-lg font-black text-foreground shadow-none focus-visible:ring-0"
                                value={estTimeInput}
                                onChange={(event) => setEstTimeInput(event.target.value.replace(/[^\d]/g, '').slice(0, 3))}
                                placeholder="20"
                            />
                            <span className="text-[10px] font-semibold text-muted-foreground">分</span>
                        </div>
                    </div>
                    {feePresets && feePresets.length > 0 ? (
                        <div className="flex items-center gap-1.5" role="group" aria-label="常用金額">
                            {feePresets.map((preset) => {
                                const cents = String(Math.round(preset * 100));
                                const active = feeInput === cents;
                                return (
                                    <Button
                                        key={preset}
                                        type="button"
                                        variant={active ? 'default' : 'outline'}
                                        className={`h-11 flex-1 rounded-xl px-0 ${preset >= 100 ? 'text-xs' : 'text-sm'} font-black tabular-nums whitespace-nowrap`}
                                        onClick={() => setFeeInput(cents)}
                                    >
                                        {preset.toFixed(2)}
                                    </Button>
                                );
                            })}
                        </div>
                    ) : null}
                    {feeHint ? (
                        <p className="mt-1 text-right text-[11px] font-semibold text-brand">{feeHint}</p>
                    ) : null}
                    {tipInference?.status === 'tip' ? (
                        <div className="mt-1 flex items-center justify-end gap-1.5">
                            <span className="text-[11px] font-semibold text-amber-300">
                                含小費 ${tipInference.option.tip.toFixed(2)}（{tipInference.option.base.toFixed(2)}＋{tipInference.option.tip.toFixed(2)}）
                            </span>
                            {onApplyTip ? (
                                <button
                                    type="button"
                                    onClick={() => onApplyTip(tipInference.option.tip)}
                                    className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300"
                                >
                                    記入小費
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    {tipInference?.status === 'ambiguous' ? (
                        <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5">
                            <span className="text-[11px] font-semibold text-amber-300">撞號，請選：</span>
                            {tipInference.options.map((opt) => (
                                <button
                                    key={`${opt.base}-${opt.tip}`}
                                    type="button"
                                    onClick={() => onApplyTip?.(opt.tip)}
                                    className="rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold text-amber-200"
                                >
                                    {opt.tip > 0 ? `${opt.base.toFixed(2)}＋${opt.tip}` : `${opt.base.toFixed(2)}（無小費）`}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    {tipInference?.status === 'none' && hasMinutes ? (
                        <p className="mt-1 text-right text-[10px] font-semibold text-muted-foreground">
                            金額不符分鐘階梯＋小費檔（請確認輸入）
                        </p>
                    ) : null}
                    {/*
                      估時來源一定要跟分鐘數一起顯示。三種來源可信度不同：
                      平台時間是對方給的事實、歷史是統計推論、手動是我自己判斷。
                      只顯示「20 分」會讓人誤以為是平台給的，接單決策就會建立在錯的前提上。
                    */}
                    {Number(estTimeInput) > 0 && estTimeSource ? (
                        <div className="mt-1 flex items-center justify-end">
                            <button
                                type="button"
                                onClick={onToggleEstTimeSource}
                                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                    estTimeSource === 'manual'
                                        ? 'bg-amber-500/10 text-amber-300'
                                        : estTimeSource === 'platform'
                                          ? 'bg-emerald-500/10 text-emerald-300'
                                          : 'text-muted-foreground'
                                }`}
                                title="點擊可標記為平台實際顯示時間或手動設定"
                            >
                                <span className="h-1 w-1 rounded-full bg-current" />
                                估時來源：{describeEstimateSource(estTimeSource)}
                                {onToggleEstTimeSource ? '（點切換）' : ''}
                            </button>
                        </div>
                    ) : null}

                    <div className="grid grid-cols-2 gap-1.5">
                        <div className="rounded-xl bg-emerald-500/15 px-2.5 py-1.5">
                            <p className="text-[9px] font-bold text-emerald-300/80">法定下限</p>
                            <p className="text-sm font-black leading-tight text-emerald-300">
                                {legalMinimum === null ? '待填時間' : `$${legalMinimum.toFixed(0)}`}
                                {/*
                                  門檻與顯示精度要一致：原本用 > 0.5 判斷卻用 toFixed(0) 顯示，
                                  差額 0.4 元時既不會顯示差額、也說不上「已達標」，兩邊都空著看起來像沒算。
                                  改成以 > 0 為界（互斥且窮盡），差額用 2 位小數才不會被四捨五入成 0。
                                */}
                                {legalMinimum !== null && legalShortfall > 0 && (
                                    <span className="ml-1 text-[10px] text-amber-300">少 ${legalShortfall.toFixed(2)}</span>
                                )}
                                {legalMinimum !== null && legalShortfall <= 0 && (
                                    <span className="ml-1 text-[10px] opacity-80">已達標</span>
                                )}
                            </p>
                        </div>
                        <div className="rounded-xl bg-slate-400/15 px-2.5 py-1.5">
                            <p className="text-[9px] font-bold text-slate-300/80">目標容許時間</p>
                            <p className="text-sm font-black leading-tight text-slate-200">
                                {hasQuote && hasMinutes ? `${allowedMinutes.toFixed(1)} 分` : '—'}
                            </p>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                        {[1, 2, 3].map((preset) => (
                            <Button
                                key={preset}
                                type="button"
                                className="h-9 rounded-xl text-sm font-bold"
                                variant={batchCount === preset ? 'default' : 'outline'}
                                onClick={() => handleBatchCountChange(String(preset))}
                            >
                                {preset === 1 ? '1 單' : `${preset} 疊單`}
                            </Button>
                        ))}
                    </div>

                    <div className={`rounded-2xl border border-black/5 px-3 py-2 ${evalConfig.bgColor}`}>
                        <div className="flex items-baseline justify-between gap-2">
                            <p className={`text-lg font-black leading-tight ${evalConfig.textColor}`}>
                                {hasQuote ? (hasMinutes ? `$${Math.round(perHour)}/時` : '待填時間') : '待輸入'}
                                <span className="ml-2 text-xs font-bold opacity-80">
                                    {hasQuote && hasMinutes ? `$${perMinute.toFixed(2)}/分` : ''}
                                </span>
                            </p>
                            <p className={`shrink-0 text-xs font-black ${evalConfig.textColor}`}>{hasQuote ? evalConfig.title : ''}</p>
                        </div>
                        {!hasQuote && (
                            <p className={`mt-0.5 text-[11px] font-medium leading-snug opacity-90 ${evalConfig.textColor}`}>
                                {evalConfig.subtitle}
                            </p>
                        )}
                    </div>

                    {lowFeeWarning && (
                        <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-[11px] font-semibold text-destructive">
                            每分鐘報酬偏低，請謹慎評估。
                        </p>
                    )}
                </CardContent>
            </Card>

            {children}

            <div className="sticky bottom-[calc(3.7rem+env(safe-area-inset-bottom))] z-20 mt-auto grid grid-cols-[auto_1fr] items-center gap-2 rounded-[1.15rem] border border-primary/20 bg-background px-2 py-2 shadow-[0_-4px_20px_rgba(0,0,0,0.16)]">
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label="清除算單輸入"
                    onClick={onClear}
                    className="h-11 w-11 rounded-2xl border border-border/70 bg-card outdoor-boost"
                >
                    <Eraser className="h-4 w-4" />
                </Button>
                <Button className="h-11 rounded-2xl text-base font-black tracking-wide outdoor-boost" onClick={onStart} disabled={!hasQuote}>
                    <Rocket className="mr-2 h-5 w-5" />
                    開始配送
                </Button>
            </div>
        </div>
    );
};