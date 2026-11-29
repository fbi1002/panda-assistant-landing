'use client';

import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ESTIMATE_MODEL_META } from '@/features/delivery/main/lib/estimate-model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Bike, Gauge, RotateCcw, Target } from 'lucide-react';
import { POWER_MODE_LABEL, POWER_MODE_OPTIONS, getVehicleDisplayName } from '@/features/delivery/main/lib/settings-utils';
import type { PowerMode, VehicleId, VehicleProfile } from '@/features/delivery/main/types';

export interface SettingsViewSettings {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  longPressConfirmEnabled: boolean;
  gpsRecordEnabled: boolean;
  distanceCorrectionEnabled: boolean;
  takeRateEnabled: boolean;
  hudEnabled: boolean;
  hudMode: 'full' | 'simple';
  hudSizePercent: number;
  hudAutoSimplifySeconds: number;
  dailyGoal: number;
  blacklist: string[];
  /** 介面與字體縮放（%） */
  uiScalePercent: number;
  /** 預設接單秒數（10/20/30）：服務時間要從接單起算，起始時間往回推這麼多秒。 */
  acceptOffsetSeconds: number;
  /** 加單建議目標（元/分）。 */
  addOnTargetPerMinute: number;
  /** 加單建議容許稀釋（%）。 */
  addOnDilutionPercent: number;
  hudOpacityPercent: number;
  /** 金額輸入「末兩位為分」（4500 → 45.00）；預設開。 */
  feeInputCents: boolean;
}

export interface SettingsViewProps {
  appVersion: string;
  vehicles: VehicleProfile[];
  activeVehicleId: VehicleId;
  vehicleVariableCostPerKm: number;
  onChangeActiveVehicle: (id: VehicleId) => void;
  onUpdateVehicle: (id: VehicleId, patch: Partial<VehicleProfile>) => void;
  settings: SettingsViewSettings;
  hudAutoSimplifyOptions: readonly number[];
  onUpdateSettings: (patch: Partial<SettingsViewSettings>) => void;
  onHudEnabledChange: (enabled: boolean) => void;
  hudPermissionMissing: boolean;
  hudError: boolean;
  onResetShift: () => void;
  /** Reserved: the export entry was removed from Settings on purpose (export stays on the 戰績 page). */
  onExportDailySnapshots?: () => void;
  hudPreview: { widthDp: number; heightDp: number; hudAspect: number };
  /** 計算規則版本（專法上路後可切換 legacy / act-20260721 做對照）。 */
  rulesVersion?: string;
  ruleOptions?: ReadonlyArray<{ version: string; label: string }>;
  onChangeRules?: (version: string) => void;
  /** 可選的介面縮放級距（%）。 */
  uiScaleOptions?: readonly number[];
}

const AUTO_SIMPLIFY_LABEL: Record<number, string> = {
  0: '不使用',
  10: '10 秒',
  20: '20 秒',
  30: '30 秒',
};

export const SettingsView = ({
  appVersion,
  vehicles,
  activeVehicleId,
  vehicleVariableCostPerKm,
  onChangeActiveVehicle,
  onUpdateVehicle,
  settings,
  hudAutoSimplifyOptions,
  onUpdateSettings,
  onHudEnabledChange,
  hudPermissionMissing,
  hudError,
  onResetShift,
  hudPreview,
  rulesVersion,
  ruleOptions,
  onChangeRules,
  uiScaleOptions,
}: SettingsViewProps) => {
  const activeVehicle = vehicles.find((vehicle) => vehicle.id === activeVehicleId) ?? vehicles[0] ?? null;

  return (
    <div className="space-y-3 pb-4">
      {uiScaleOptions && uiScaleOptions.length > 0 && (
        <Card className="border-primary/15 bg-card/90">
          <CardHeader className="space-y-1 p-4 pb-2">
            <CardTitle className="text-base font-black">顯示與字體</CardTitle>
            <CardDescription className="text-xs">
              整體放大／縮小（字體、間距與按鈕一起變），騎車戴手套時建議 115%
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-4 gap-2 p-4 pt-0">
            {uiScaleOptions.map((scale) => (
              <Button
                key={scale}
                variant={settings.uiScalePercent === scale ? 'default' : 'outline'}
                className="h-10 rounded-xl text-[11px] font-bold"
                onClick={() => onUpdateSettings({ uiScalePercent: scale })}
              >
                {scale}%
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="border-primary/15 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">車輛與目標</CardTitle>
          <CardDescription className="text-xs">每日目標用於今日進度；車輛成本只供戰績花費對照，不影響算單評級</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Target className="h-3.5 w-3.5" /> 每日目標
            </Label>
            <Input
              type="tel"
              inputMode="numeric"
              value={String(settings.dailyGoal)}
              onChange={(event) => onUpdateSettings({ dailyGoal: Math.max(0, Number(event.target.value.replace(/[^0-9]/g, '') || 0)) })}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Bike className="h-3.5 w-3.5" /> 使用車輛
            </Label>
            <div className="grid grid-cols-2 gap-2">
              {vehicles.map((vehicle) => (
                <Button
                  key={vehicle.id}
                  variant={vehicle.id === activeVehicleId ? 'default' : 'outline'}
                  className="h-11 rounded-xl text-xs font-bold"
                  onClick={() => onChangeActiveVehicle(vehicle.id)}
                >
                  {getVehicleDisplayName(vehicle)}
                </Button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              每公里變動成本估算 ${vehicleVariableCostPerKm.toFixed(2)}（{POWER_MODE_LABEL[activeVehicle?.powerMode ?? 'gas']}）
            </p>
          </div>

          {activeVehicle && activeVehicle.powerMode !== 'gas' && (
            <div className="space-y-1.5">
              <Label htmlFor="vehicle-monthly-fee" className="text-xs font-semibold text-muted-foreground">每月固定費（元）</Label>
              <Input
                id="vehicle-monthly-fee"
                type="text"
                inputMode="numeric"
                value={String(activeVehicle.monthlyFixedCost)}
                onChange={(event) => {
                  const value = Number(event.target.value.replace(/\D/g, ''));
                  if (Number.isSafeInteger(value)) onUpdateVehicle(activeVehicle.id, { monthlyFixedCost: value });
                }}
              />
              <p className="text-[11px] text-muted-foreground">
                月費與每公里變動成本分開。月租方案的超額費用以實際帳單為準。
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Gauge className="h-3.5 w-3.5" /> 動力模式
            </Label>
            <div className="grid grid-cols-3 gap-2">
              {POWER_MODE_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  variant={(activeVehicle?.powerMode ?? 'gas') === option.value ? 'default' : 'outline'}
                  className="h-10 rounded-xl text-[11px] font-bold"
                  onClick={() => {
                    if (!activeVehicle) return;
                    onUpdateVehicle(activeVehicle.id, { powerMode: option.value as PowerMode });
                  }}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-primary/15 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">懸浮 HUD</CardTitle>
          <CardDescription className="text-xs">完整版顯示全部指標；精簡版只顯示即時收入數字。注意：少數 App（系統設定、銀行、權限畫面）會依 Android 安全機制主動隱藏懸浮窗，回到桌面或原 App 就會恢復。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          <ToggleRow
            label="啟用背景懸浮 HUD"
            hint="需一次性允許「顯示在其他應用程式上層」權限"
            checked={settings.hudEnabled}
            onCheckedChange={onHudEnabledChange}
          />
          {settings.hudEnabled && (hudPermissionMissing || hudError) && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#775c3c] bg-[#3c3021] p-3 text-xs text-[#ffe0a5]">
              <span>{hudPermissionMissing ? 'Android 尚未允許顯示浮窗。' : '暫時無法啟動懸浮 HUD。'}</span>
              <Button size="sm" variant="outline" onClick={() => onHudEnabledChange(true)}>重新取得權限</Button>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">HUD 版型</Label>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={settings.hudMode === 'full' ? 'default' : 'outline'}
                className="h-10 rounded-xl text-xs font-bold"
                onClick={() => onUpdateSettings({ hudMode: 'full' })}
              >
                完整版
              </Button>
              <Button
                variant={settings.hudMode === 'simple' ? 'default' : 'outline'}
                className="h-10 rounded-xl text-xs font-bold"
                onClick={() => onUpdateSettings({ hudMode: 'simple' })}
              >
                精簡版（正圓）
              </Button>
            </div>
          </div>

          {settings.hudMode === 'full' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-muted-foreground">完整 HUD 大小</Label>
                <span className="text-xs font-black">{Math.round(settings.hudSizePercent)}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={112}
                step={1}
                value={settings.hudSizePercent}
                onChange={(event) => onUpdateSettings({ hudSizePercent: Number(event.target.value) })}
                className="w-full accent-[hsl(var(--brand))]"
              />
              <p className="text-[11px] text-muted-foreground">
                預覽尺寸約 {Math.round(hudPreview.widthDp)} × {Math.round(hudPreview.heightDp)} dp
              </p>
            </div>
          ) : (
            <p className="rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
              精簡版固定為 72 × 72 dp 正圓，只顯示即時收入數字，不隨大小滑桿變動。
            </p>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">完整版幾秒後自動切精簡</Label>
            <div className="grid grid-cols-4 gap-2">
              {hudAutoSimplifyOptions.map((seconds) => (
                <Button
                  key={seconds}
                  variant={settings.hudAutoSimplifySeconds === seconds ? 'default' : 'outline'}
                  className="h-10 rounded-xl text-[11px] font-bold"
                  onClick={() => onUpdateSettings({ hudAutoSimplifySeconds: seconds })}
                >
                  {AUTO_SIMPLIFY_LABEL[seconds] ?? `${seconds} 秒`}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 加單建議的門檻（使用者可調） */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">加單建議</CardTitle>
          <CardDescription className="text-xs">
            HUD 與主頁的夾單面板會用這兩個數字判斷「建議接／可接／不建議」。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">目標（元／分）</Label>
            <div className="grid grid-cols-3 gap-2">
              {[4, 4.1, 4.5].map((value) => (
                <Button
                  key={value}
                  variant={settings.addOnTargetPerMinute === value ? 'default' : 'outline'}
                  className="h-9 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ addOnTargetPerMinute: value })}
                >
                  {value.toFixed(1)}
                </Button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">容許稀釋（%）</Label>
            <div className="grid grid-cols-3 gap-2">
              {[10, 15, 20].map((percent) => (
                <Button
                  key={percent}
                  variant={settings.addOnDilutionPercent === percent ? 'default' : 'outline'}
                  className="h-9 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ addOnDilutionPercent: percent })}
                >
                  {percent}%
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
      {/* HUD 不透明度（#3）：太透明看不到、太不透明擋畫面，讓使用者自己調。 */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">HUD 不透明度</CardTitle>
          <CardDescription className="text-xs">
            浮窗越透明越好看到後方地圖；太低會看不清楚數字。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-4 gap-2 p-4 pt-0">
          {[60, 70, 85, 100].map((percent) => (
            <Button
              key={percent}
              variant={settings.hudOpacityPercent === percent ? 'default' : 'outline'}
              className="h-9 rounded-xl text-xs font-bold"
              onClick={() => onUpdateSettings({ hudOpacityPercent: percent })}
            >
              {percent}%
            </Button>
          ))}
        </CardContent>
      </Card>
      {/* 金額輸入「末兩位為分」：POS 式輸入，打 4500 就是 45.00 元。 */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">金額以分為單位</CardTitle>
          <CardDescription className="text-xs">
            開啟後打 4500＝$45.00、10050＝$100.50（1～2 位數仍照元計算，例：45＝$45.00）。
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <ToggleRow
            label="末兩位視為「分」"
            hint="主頁金額欄、加單面板與 HUD 數字鍵都適用；輸入時會顯示＝多少元。"
            checked={settings.feeInputCents}
            onCheckedChange={(checked) => onUpdateSettings({ feeInputCents: checked })}
          />
        </CardContent>
      </Card>
      {/* 預設接單秒數（10/20/30）：影響從接單起算的服務時間。 */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">預設接單秒數</CardTitle>
          <CardDescription className="text-xs">
            接單當下通常來不及馬上填，這段時間也要算進服務時間（專法從接單起算）。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-2 p-4 pt-0">
          {[10, 20, 30].map((seconds) => (
            <Button
              key={seconds}
              variant={settings.acceptOffsetSeconds === seconds ? 'default' : 'outline'}
              className="h-10 rounded-xl text-xs font-bold"
              onClick={() => onUpdateSettings({ acceptOffsetSeconds: seconds })}
            >
              {seconds} 秒
            </Button>
          ))}
        </CardContent>
      </Card>

      <Card className="border-primary/15 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">提示與安全</CardTitle>
          <CardDescription className="text-xs">只保留日常會用到的開關</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 p-4 pt-0">
          <ToggleRow
            label="音效提示"
            checked={settings.soundEnabled}
            onCheckedChange={(checked) => onUpdateSettings({ soundEnabled: checked })}
          />
          <ToggleRow
            label="震動提示"
            checked={settings.vibrationEnabled}
            onCheckedChange={(checked) => onUpdateSettings({ vibrationEnabled: checked })}
          />
          <ToggleRow
            label="長按確認（完成）"
            hint="取消已改為單擊，並提供 8 秒復原"
            checked={settings.longPressConfirmEnabled}
            onCheckedChange={(checked) => onUpdateSettings({ longPressConfirmEnabled: checked })}
          />
          <ToggleRow
            label="顯示接單率"
            checked={settings.takeRateEnabled}
            onCheckedChange={(checked) => onUpdateSettings({ takeRateEnabled: checked })}
          />
        </CardContent>
      </Card>

      {/* 估時模型來源（唯讀）：讓使用者知道「模型預估」是從哪批資料算的。 */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">估時模型來源</CardTitle>
          <CardDescription className="text-xs">
            「模型預估」＝你的報酬明細算出的 P80（八成訂單會在這時間內完成），不是平台 ETA。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-2 p-4 pt-0 text-center">
          <div className="rounded-xl bg-background/60 px-2 py-1.5">
            <p className="text-[9px] font-bold text-muted-foreground">明細筆數</p>
            <p className="text-sm font-black tabular-nums">{ESTIMATE_MODEL_META.orders}</p>
          </div>
          <div className="rounded-xl bg-background/60 px-2 py-1.5">
            <p className="text-[9px] font-bold text-muted-foreground">期數</p>
            <p className="text-sm font-black tabular-nums">{ESTIMATE_MODEL_META.periods.length}</p>
          </div>
          <div className="rounded-xl bg-background/60 px-2 py-1.5">
            <p className="text-[9px] font-bold text-muted-foreground">最後更新</p>
            <p className="text-sm font-black tabular-nums">{ESTIMATE_MODEL_META.generatedAt.slice(5, 10)}</p>
          </div>
        </CardContent>
      </Card>
      {/*
        專法已於 2026-07-21 上路，不再提供 legacy 切換（切換器會讓人以為還能用舊制）。
        改成唯讀的費率依據卡，隨時可查目前套用的是哪套規則。
      */}
      <Card className="border-border/60 bg-card/80">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">專法費率（現行）</CardTitle>
          <CardDescription className="text-xs">
            2026-07-21 起適用；里程與固定費不列入報酬，小費不計入法定下限。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 p-4 pt-0">
          <div className="grid grid-cols-3 gap-1.5">
            <div className="rounded-xl bg-emerald-500/12 px-2 py-1.5 text-center">
              <p className="text-[10px] font-bold text-emerald-400/80">每單地板</p>
              <p className="text-sm font-black text-emerald-400">$45</p>
            </div>
            <div className="rounded-xl bg-white/5 px-2 py-1.5 text-center">
              <p className="text-[10px] font-bold text-muted-foreground">每分鐘</p>
              <p className="text-sm font-black">$4.0833</p>
            </div>
            <div className="rounded-xl bg-white/5 px-2 py-1.5 text-center">
              <p className="text-[10px] font-bold text-muted-foreground">金額進位</p>
              <p className="text-sm font-black">0.1 元</p>
            </div>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            服務時間從「接單」起算（前往店家＋候餐＋配送）：未滿 30 秒不計、滿 30 秒進位 1 分鐘。
            疊單的每一單都以整趟時間計（時間重疊，不是接力）。
          </p>
          <p className="text-[11px] leading-snug text-muted-foreground">
            精確算式：<span className="font-bold text-foreground">11 分內一律 $45</span>；第 12 分起
            <span className="font-bold text-foreground"> 4.0833 × 服務分鐘</span>
            （12 分 $49.0、15 分 $61.3、20 分 $81.7），結果進位到 0.1 元。倍率與里程都不參與。
          </p>
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/80">
        <CardContent className="flex items-center justify-between gap-3 p-4">
          <div>
            <p className="text-sm font-bold">重置今日班次</p>
            <p className="text-[11px] text-muted-foreground">清除今日單數與收入統計，戰績紀錄保留</p>
          </div>
          <Button variant="outline" className="h-10 rounded-xl text-xs font-bold" onClick={onResetShift}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            重置
          </Button>
        </CardContent>
      </Card>

      <p className="pb-2 text-center text-[11px] text-muted-foreground">接單輔助程式 {appVersion}</p>
    </div>
  );
};

function ToggleRow({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div>
        <p className="text-sm font-semibold">{label}</p>
        {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}