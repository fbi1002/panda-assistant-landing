'use client';

import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ESTIMATE_MODEL_META } from '@/features/delivery/main/lib/estimate-model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RotateCcw, Target } from 'lucide-react';

export interface SettingsViewSettings {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  longPressConfirmEnabled: boolean;
  takeRateEnabled: boolean;
  hudEnabled: boolean;
  hudMode: 'full' | 'simple';
  hudDockSide: 'left' | 'right';
  hudSizePercent: number;
  hudAutoSimplifySeconds: number;
  dailyGoal: number;
  blacklist: string[];
  /** 介面與字體縮放（%） */
  uiScalePercent: number;
  /** 加單建議目標（元/分）。 */
  addOnTargetPerMinute: number;
  /** 加單建議容許稀釋（%）。 */
  addOnDilutionPercent: number;
  hudOpacityPercent: number;
  /** 白色主題（與白色熊貓介面一致）。 */
  lightTheme: boolean;
}

export interface SettingsViewProps {
  appVersion: string;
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
  return (
    <div className="space-y-3 pb-4">
      <Card className="border-primary/15 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">主題</CardTitle>
          <CardDescription className="text-xs">白色主題與白色熊貓介面一致（白底、深字）；關閉即回純黑主題。</CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <ToggleRow
            label="白色主題"
            hint="開啟後整體改為白底深字"
            checked={settings.lightTheme}
            onCheckedChange={(checked) => onUpdateSettings({ lightTheme: checked })}
          />
        </CardContent>
      </Card>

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
                className="h-12 rounded-xl text-xs font-bold"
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
          <CardTitle className="text-base font-black">每日目標</CardTitle>
          <CardDescription className="text-xs">設定每日收入目標，查看今日進度；車輛選擇與維護成本請至「車輛」分頁調整。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Target className="h-3.5 w-3.5" /> 每日目標
            </Label>
            <div className="flex items-center gap-2">
              <Button variant="outline" className="h-12 w-12 shrink-0 rounded-xl text-base font-black" onClick={() => onUpdateSettings({ dailyGoal: Math.max(0, settings.dailyGoal - 100) })}>-100</Button>
              <Input
                type="tel"
                inputMode="numeric"
                className="h-12 flex-1"
                value={String(settings.dailyGoal)}
                onChange={(event) => onUpdateSettings({ dailyGoal: Math.max(0, Number(event.target.value.replace(/[^0-9]/g, '') || 0)) })}
              />
              <Button variant="outline" className="h-12 w-12 shrink-0 rounded-xl text-base font-black" onClick={() => onUpdateSettings({ dailyGoal: settings.dailyGoal + 100 })}>+100</Button>
            </div>
          </div>

        </CardContent>
      </Card>

      <Card className="border-primary/15 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-2">
          <CardTitle className="text-base font-black">懸浮 HUD</CardTitle>
          <CardDescription className="text-xs">待命 HUD 會吸附在螢幕側邊；執行中可收合成短條或展開多單清單。少數 App（系統設定、銀行、權限畫面）會依 Android 安全機制主動隱藏懸浮窗。</CardDescription>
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

          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground">HUD 模式</Label>
            <div className="grid grid-cols-2 gap-2">
              {([['full', '完整'], ['simple', '精簡']] as const).map(([mode, label]) => (
                <Button
                  key={mode}
                  variant={settings.hudMode === mode ? 'default' : 'outline'}
                  className="h-12 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ hudMode: mode })}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground">待命吸附側</Label>
            <div className="grid grid-cols-2 gap-2">
              {(['left', 'right'] as const).map((side) => (
                <Button
                  key={side}
                  variant={settings.hudDockSide === side ? 'default' : 'outline'}
                  className="h-12 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ hudDockSide: side })}
                >
                  {side === 'left' ? '吸附左側' : '吸附右側'}
                </Button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">拖曳 HUD 時可調整上下位置；待命時會回到選擇的側邊。</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-muted-foreground">HUD 大小</Label>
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
              展開 HUD 約 {Math.round(hudPreview.widthDp)} × {Math.round(hudPreview.heightDp)} dp
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">展開後閒置多久自動收合</Label>
            <div className="grid grid-cols-4 gap-2">
              {hudAutoSimplifyOptions.map((seconds) => (
                <Button
                  key={seconds}
                  variant={settings.hudAutoSimplifySeconds === seconds ? 'default' : 'outline'}
                  className="h-12 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ hudAutoSimplifySeconds: seconds })}
                >
                  {AUTO_SIMPLIFY_LABEL[seconds] ?? `${seconds} 秒`}
                </Button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="hud-opacity" className="text-xs font-semibold text-muted-foreground">HUD 不透明度</Label>
              <span className="text-xs font-black">{settings.hudOpacityPercent}%</span>
            </div>
            <input
              id="hud-opacity"
              type="range"
              min={40}
              max={100}
              step={1}
              value={settings.hudOpacityPercent}
              onChange={(event) => onUpdateSettings({ hudOpacityPercent: Number(event.target.value) })}
              className="w-full accent-[hsl(var(--brand))]"
            />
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
                  className="h-12 rounded-xl text-xs font-bold"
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
                  className="h-12 rounded-xl text-xs font-bold"
                  onClick={() => onUpdateSettings({ addOnDilutionPercent: percent })}
                >
                  {percent}%
                </Button>
              ))}
            </div>
          </div>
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
          <div className="rounded-xl bg-background/60 px-2 py-2">
            <p className="text-[11px] font-bold text-muted-foreground">明細筆數</p>
            <p className="text-sm font-black tabular-nums">{ESTIMATE_MODEL_META.orders}</p>
          </div>
          <div className="rounded-xl bg-background/60 px-2 py-2">
            <p className="text-[11px] font-bold text-muted-foreground">期數</p>
            <p className="text-sm font-black tabular-nums">{ESTIMATE_MODEL_META.periods.length}</p>
          </div>
          <div className="rounded-xl bg-background/60 px-2 py-2">
            <p className="text-[11px] font-bold text-muted-foreground">最後更新</p>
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
            <div className="rounded-xl bg-emerald-500/12 px-2 py-2 text-center">
              <p className="text-[11px] font-bold text-emerald-400/80">每單地板</p>
              <p className="text-sm font-black text-emerald-400">$45</p>
            </div>
            <div className="rounded-xl bg-white/5 px-2 py-2 text-center">
              <p className="text-[11px] font-bold text-muted-foreground">每分鐘</p>
              <p className="text-sm font-black">$4.0833</p>
            </div>
            <div className="rounded-xl bg-white/5 px-2 py-2 text-center">
              <p className="text-[11px] font-bold text-muted-foreground">金額進位</p>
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
          <Button variant="outline" className="h-12 rounded-xl text-xs font-bold" onClick={onResetShift}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            重置
          </Button>
        </CardContent>
      </Card>

      <p className="pb-2 text-center text-[11px] text-muted-foreground">熊貓跑單輔助 {appVersion}</p>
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