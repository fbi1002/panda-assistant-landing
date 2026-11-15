'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Eraser, Rocket, Siren } from 'lucide-react';
import { HUALIEN_ADDON_HIDDEN_DISTANCE_RISK_FEE, HUALIEN_FIXED_FEE } from "@/features/delivery/main/lib/offer-evaluation";
import { normalizeDigitChars, normalizeMoneyInputDisplay } from "@/features/delivery/main/lib/run-utils";
import { POWER_MODE_LABEL, getVehicleDisplayName } from "@/features/delivery/main/lib/settings-utils";
import type { PowerMode, VehicleProfile } from "@/features/delivery/main/types";

interface IdleEvalConfig {
    title: string;
    subtitle: string;
    textColor: string;
    bgColor: string;
}

export interface IdlePanelProps {
    children?: React.ReactNode;
    activeVehicle: VehicleProfile | null | undefined;
    activePowerMode: PowerMode;
    multiplierBaseFeeInput: string;
    setMultiplierBaseFeeInput: React.Dispatch<React.SetStateAction<string>>;
    multiplier: number;
    dayOrders: number;
    dayTotal: number;
    blacklistCheckInput: string;
    setBlacklistCheckInput: React.Dispatch<React.SetStateAction<string>>;
    isBlacklisted: boolean;
    evalConfig: IdleEvalConfig;
    batchCount: number;
    handleBatchCountChange: (value: string) => void;
    feeInput: string;
    setFeeInput: React.Dispatch<React.SetStateAction<string>>;
    lowFeeWarning: boolean;
    estimatedKm: number;
    tripCost: number;
    netProfit: number;
    idleEval: { hiddenDistanceFee: number };
    activeVehicleVariableCostPerKm: number;
    estTimeInput: string;
    handleClearInputs: () => void;
    handleStartDelivery: () => void;
    /**
     * 是否顯示「距離模型」相關欄位（預估距離／里程成本／隱藏距離費）。
     * 專法計價只看時間，platform 模式應傳 false，避免誤導使用者以為報酬跟里程有關。
     */
    showDistanceModel?: boolean;
    /** 接單已過幾分鐘（0＝剛接單）；專法服務期間從接單起算。 */
    acceptOffsetMinutes?: number;
    onAcceptOffsetChange?: (minutes: number) => void;
}

export const IdlePanel = ({
    children,
    activeVehicle,
    activePowerMode,
    multiplierBaseFeeInput,
    setMultiplierBaseFeeInput,
    multiplier,
    dayOrders,
    dayTotal,
    blacklistCheckInput,
    setBlacklistCheckInput,
    isBlacklisted,
    evalConfig,
    batchCount,
    handleBatchCountChange,
    feeInput,
    setFeeInput,
    lowFeeWarning,
    estimatedKm,
    tripCost,
    netProfit,
    idleEval,
    activeVehicleVariableCostPerKm,
    estTimeInput,
    handleClearInputs,
    handleStartDelivery,
    showDistanceModel = true,
    acceptOffsetMinutes = 0,
    onAcceptOffsetChange,
}: IdlePanelProps) => {
    const vehicleName = getVehicleDisplayName(activeVehicle);
    const activePowerModeLabel = POWER_MODE_LABEL[activePowerMode];
    const monthlyFee = activeVehicle?.monthlyFixedCost ?? 0;

    return (
        <div className="space-y-3">
            <section className="rounded-[1.25rem] border border-primary/20 bg-[linear-gradient(135deg,hsl(var(--primary)/0.16),hsl(var(--background))_65%)] px-4 py-3 shadow-[0_14px_30px_rgba(0,0,0,0.16)]">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">目前車輛</p>
                        <p className="mt-1 text-base font-black text-foreground">{vehicleName}</p>
                        {activePowerMode !== 'gas' && monthlyFee > 0 && (
                            <p className="mt-1 text-xs font-semibold text-muted-foreground">
                                月費 {monthlyFee.toLocaleString('zh-TW')} 元
                            </p>
                        )}
                    </div>
                    <div className="rounded-full border border-primary/20 bg-background/80 px-3 py-1 text-right shadow-sm">
                        <p className="text-[10px] font-semibold text-muted-foreground">動力模式</p>
                        <p className="text-sm font-bold text-primary">{activePowerModeLabel}</p>
                    </div>
                </div>
                <div className="mt-3 flex items-center gap-2 rounded-2xl border border-primary/15 bg-background/80 p-2 shadow-sm">
                    <Label className="shrink-0 text-xs font-bold text-primary">倍率基準</Label>
                    <Input
                        type="text"
                        inputMode="decimal"
                        className="h-10 border-input bg-background text-sm font-extrabold text-primary shadow-none focus-visible:ring-primary/25"
                        value={multiplierBaseFeeInput}
                        onChange={(event) => {
                            const normalized = normalizeDigitChars(event.target.value).replace(/[^0-9.]/g, '');
                            const dotIndex = normalized.indexOf('.');
                            const safe =
                                dotIndex >= 0
                                    ? `${normalized.slice(0, dotIndex + 1)}${normalized.slice(dotIndex + 1).replace(/\./g, '')}`
                                    : normalized;
                            setMultiplierBaseFeeInput(safe);
                        }}
                        placeholder="輸入倍率基準"
                    />
                    <div className="shrink-0 rounded-full bg-primary px-3 py-1 text-xs font-black text-primary-foreground">
                        {multiplier.toFixed(2)}x
                    </div>
                </div>
            </section>

            <section className="grid grid-cols-2 gap-3">
                <Card className="border-primary/15 bg-card/90 shadow-sm">
                    <CardContent className="p-3 text-center">
                        <p className="text-[11px] font-medium text-muted-foreground">今日單數</p>
                        <p className="mt-1 text-2xl font-black text-foreground">{dayOrders}</p>
                    {onAcceptOffsetChange && (
                        <div className="mt-2 space-y-1.5 rounded-xl border border-border/70 bg-background px-3 py-2">
                            <div className="flex items-center justify-between">
                                <Label className="text-[11px] font-semibold text-muted-foreground">接單時間</Label>
                                <span className="text-[10px] text-muted-foreground">服務期間從接單起算</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5">
                                {[0, 1, 2, 5].map((minutes) => (
                                    <Button
                                        key={minutes}
                                        type="button"
                                        variant={acceptOffsetMinutes === minutes ? 'default' : 'outline'}
                                        className="h-8 rounded-lg px-1 text-[11px] font-bold"
                                        onClick={() => onAcceptOffsetChange(minutes)}
                                    >
                                        {minutes === 0 ? '剛剛' : `${minutes} 分前`}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    </CardContent>
                </Card>
                <Card className="border-primary/15 bg-card/90 shadow-sm">
                    <CardContent className="p-3 text-center">
                        <p className="text-[11px] font-medium text-muted-foreground">今日收入</p>
                        <p className="mt-1 text-2xl font-black text-foreground">${dayTotal.toFixed(2)}</p>
                    </CardContent>
                </Card>
            </section>

            <Card className="border-primary/15 bg-card/90 shadow-sm">
                <CardContent className="p-3">
                    <div className="relative">
                        <Input
                            type="text"
                            className="h-10 w-full rounded-xl border-input bg-background pl-9 text-sm shadow-none"
                            placeholder="輸入黑名單地址、關鍵字或備註"
                            value={blacklistCheckInput}
                            onChange={(event) => setBlacklistCheckInput(event.target.value)}
                        />
                        <Siren className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        {isBlacklisted && (
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-destructive/92">
                                <p className="flex items-center gap-2 text-sm font-bold text-destructive-foreground">
                                    <Siren className="h-4 w-4" />
                                    此單位於黑名單，請勿接單
                                </p>
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            <Card className="overflow-hidden border-primary/20 bg-card/95 shadow-[0_18px_40px_rgba(15,23,42,0.08)]">
                <CardHeader className="space-y-3 p-3 pb-0">
                    <div className={`rounded-[1.125rem] border border-black/5 px-4 py-3 text-center shadow-inner ${evalConfig.bgColor}`}>
                        <p className={`text-xl font-black tracking-tight ${evalConfig.textColor}`}>{evalConfig.title}</p>
                        <p className={`mt-1 text-xs font-medium opacity-90 ${evalConfig.textColor}`}>{evalConfig.subtitle}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {[1, 2, 3].map((preset) => (
                            <Button
                                key={preset}
                                type="button"
                                className="h-11 rounded-2xl text-sm font-bold"
                                variant={batchCount === preset ? 'default' : 'outline'}
                                onClick={() => handleBatchCountChange(String(preset))}
                            >
                                {preset === 1 ? '1 單' : `${preset} 單`}
                            </Button>
                        ))}
                    </div>
                </CardHeader>
                <CardContent className="space-y-4 p-3">
                    <div className="space-y-2">
                        <Label htmlFor="fee-input" className="text-sm font-semibold">總單金額</Label>
                        <div className="relative">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl font-black text-foreground/60">$</span>
                            <Input
                                id="fee-input"
                                type="tel"
                                inputMode="numeric"
                                className="h-16 rounded-[1.25rem] border-input bg-background pl-10 text-center text-[1.9rem] font-black tracking-tight shadow-none outdoor-boost outdoor-kpi"
                                value={feeInput}
                                onChange={(event) => setFeeInput(normalizeMoneyInputDisplay(event.target.value))}
                                placeholder="輸入總單金額"
                                autoFocus
                            />
                        </div>
                        {lowFeeWarning && (
                            <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">
                                {showDistanceModel
                                    ? `此單低於風險門檻，隱藏距離費可能低於 $${HUALIEN_ADDON_HIDDEN_DISTANCE_RISK_FEE.toFixed(0)}，請謹慎評估。`
                                    : '此單的每分鐘報酬偏低，請謹慎評估。'}
                            </p>
                        )}
                    </div>

                    {showDistanceModel && (
                    <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-2xl border border-[#754b65] bg-[#3d2335] px-3 py-2">
                            <p className="text-[10px] font-semibold text-[#ffd7ea]">預估距離</p>
                            <p className="mt-1 text-base font-black text-[#ffd7ea]">{estimatedKm.toFixed(1)} km</p>
                        </div>
                        <div className="rounded-2xl border border-border bg-secondary px-3 py-2">
                            <p className="text-[10px] font-semibold text-muted-foreground">估算固定費</p>
                            <p className="mt-1 text-base font-black text-foreground">${HUALIEN_FIXED_FEE.toFixed(0)}</p>
                        </div>
                    </div>
                    )}

                    {showDistanceModel && (
                    <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-2xl border border-border/70 bg-muted/45 px-3 py-2">
                            <p className="text-[10px] font-semibold text-muted-foreground">預估成本</p>
                            <p className="mt-1 text-base font-black text-foreground">${tripCost.toFixed(1)}</p>
                        </div>
                        <div className="rounded-2xl border border-primary/15 bg-primary/5 px-3 py-2">
                            <p className="text-[10px] font-semibold text-primary">預估淨利</p>
                            <p className="mt-1 text-base font-black text-primary">${netProfit.toFixed(0)}</p>
                        </div>
                    </div>
                    )}

                    <div className="space-y-1 rounded-2xl border border-border/70 bg-background px-3 py-3">
                        <div className="flex items-center justify-between">
                            <Label className="text-xs font-semibold text-muted-foreground">預估時間</Label>
                            <p className="text-lg font-black text-foreground">{estTimeInput || '0'} 分</p>
                        </div>
                        {showDistanceModel && (
                            <>
                                <p className="text-[11px] text-muted-foreground">
                                    隱藏距離費估算：{idleEval.hiddenDistanceFee.toFixed(2)}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                    {vehicleName} 每公里成本約 ${activeVehicleVariableCostPerKm.toFixed(2)}
                                </p>
                            </>
                        )}
                    </div>
                </CardContent>
            </Card>

            {children}
            <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 grid grid-cols-[auto_1fr] items-center gap-2 rounded-[1.25rem] border border-primary/20 bg-background/95 px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.16)] backdrop-blur">
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label="清除算單輸入"
                    onClick={handleClearInputs}
                    className="h-12 w-12 rounded-2xl border border-border/70 bg-card outdoor-boost"
                >
                    <Eraser className="h-4 w-4" />
                </Button>
                <Button className="h-12 rounded-2xl text-lg font-black tracking-wide outdoor-boost" onClick={handleStartDelivery} disabled={Number(feeInput) <= 0}>
                    <Rocket className="mr-2 h-5 w-5" />
                    開始跑單
                </Button>
            </div>
        </div>
    );
};