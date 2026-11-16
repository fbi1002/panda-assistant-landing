'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Siren } from 'lucide-react';
import { normalizeDigitChars } from '@/features/delivery/main/lib/run-utils';
import { formatRewardBreakdown, type OfferEvaluation } from '@/features/delivery/main/lib/offer-evaluation';

interface OfferSummaryProps {
  evaluation: OfferEvaluation;
  hasQuote: boolean;
  placeholderRates: boolean;
  batchCount: number;
  tipInput: string;
  onTipChange: (value: string) => void;
  bonusInput: string;
  onBonusChange: (value: string) => void;
  orderTimeInputs: string[];
  onOrderTimeChange: (index: number, value: string) => void;
  /** 黑名單檢查（原本在首屏，現在收進明細）。 */
  blacklistCheckInput?: string;
  onBlacklistCheckChange?: (value: string) => void;
  isBlacklisted?: boolean;
}

const normalizeDecimalInput = (value: string) =>
  normalizeDigitChars(value).replace(/[^\d.]/g, '').match(/^\d{0,6}(?:\.\d{0,2})?/)?.[0] ?? '';

const money = (value: number) => `$${value.toFixed(2)}`;

/**
 * 報酬明細（可收合）。
 *
 * 2026-11-16：算單頁改一頁式後，這裡只放「要看才展開」的東西——
 * 小費、獎金、逐單服務時間、平台公式、法定下限明細、黑名單檢查。
 * 預估時間已搬到首屏（與金額同一個輸入區），不再重複出現。
 */
export function OfferSummary({
  evaluation,
  hasQuote,
  placeholderRates,
  batchCount,
  tipInput,
  onTipChange,
  bonusInput,
  onBonusChange,
  orderTimeInputs,
  onOrderTimeChange,
  blacklistCheckInput,
  onBlacklistCheckChange,
  isBlacklisted,
}: OfferSummaryProps) {
  const { legalCheck, legalMinimumReward, legalShortfall, minuteYield, totalReward } = evaluation;
  const legalMode = legalCheck !== 'disabled';
  const summaryLine = evaluation.platformExpectedReward !== null && hasQuote
    ? `平台公式 ${money(evaluation.platformExpectedReward)}`
    : '小費／獎金／逐單時間／平台公式';

  return (
    <details className="group rounded-[1.15rem] border border-border/70 bg-card/90">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-muted-foreground">
        <span>報酬明細</span>
        <span className="truncate text-[11px] font-semibold opacity-80">{summaryLine}</span>
      </summary>

      <div className="space-y-3 px-3 pb-3">
        {evaluation.model === 'platform' ? (
          <p className="text-[11px] text-muted-foreground">
            專法計價只看服務時間（每單 45 元起、每分鐘 4.0833 元），里程與車輛成本不列入報酬。
          </p>
        ) : (
          placeholderRates && <p className="text-[11px] text-muted-foreground">里程與成本以過渡費率估算。</p>
        )}

        {legalMode && (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="offer-tip" className="text-[11px] text-muted-foreground">報價內含的小費</Label>
              <Input id="offer-tip" inputMode="decimal" value={tipInput} className="h-9"
                onChange={(event) => onTipChange(normalizeDecimalInput(event.target.value))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="offer-bonus" className="text-[11px] text-muted-foreground">報價內含的獎金</Label>
              <Input id="offer-bonus" inputMode="decimal" value={bonusInput} placeholder="無獎金請填 0" className="h-9"
                onChange={(event) => onBonusChange(normalizeDecimalInput(event.target.value))} />
            </div>
          </div>
        )}

        {legalMode && batchCount > 1 && (
          <fieldset className="space-y-1">
            <legend className="text-[11px] text-muted-foreground">各單預估服務時間（接單至送達，分）</legend>
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: batchCount }, (_, index) => (
                <Input key={index} id={`offer-order-${index}`} inputMode="decimal" className="h-9"
                  placeholder={`第 ${index + 1} 單`} value={orderTimeInputs[index] ?? ''}
                  onChange={(event) => onOrderTimeChange(index, normalizeDecimalInput(event.target.value))} />
              ))}
            </div>
          </fieldset>
        )}

        {hasQuote && (
          <div className="space-y-1 border-t border-border pt-2 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-muted-foreground">{legalMode ? '報價扣除小費' : '報價'}</p>
              <p className="font-bold tabular-nums text-primary">{money(totalReward)}</p>
            </div>
            {legalMode && <p className="text-[11px] text-muted-foreground">{formatRewardBreakdown(evaluation)}</p>}
            {minuteYield > 0 && <p className="text-[11px] text-muted-foreground">預估每分鐘 {money(minuteYield)}</p>}
          </div>
        )}

        {hasQuote && evaluation.platformExpectedReward !== null && (
          <div className="space-y-1 rounded-xl border border-border bg-background px-3 py-2 text-[11px]">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">平台公式應付（每單 45 元起、每分鐘 4.0833 元）</span>
              <span className="font-bold tabular-nums">{money(evaluation.platformExpectedReward)}</span>
            </p>
            {evaluation.platformRewardGap !== null && Math.abs(evaluation.platformRewardGap) >= 0.5 && (
              <p className={evaluation.platformRewardGap < 0 ? 'text-[#ffe0a5]' : 'text-muted-foreground'}>
                {evaluation.platformRewardGap < 0
                  ? `報價比平台公式少 ${money(Math.abs(evaluation.platformRewardGap))}，建議先核對平台明細再決定。`
                  : `報價比平台公式多 ${money(evaluation.platformRewardGap)}（含加成或活動獎金）。`}
              </p>
            )}
          </div>
        )}

        {legalCheck === 'disabled' && (
          <p className="rounded-lg border border-[#775c3c] bg-[#3c3021] px-3 py-2 text-[11px] text-[#ffe0a5]">
            目前使用歷史規則，法定基本報酬檢查已停用。
          </p>
        )}
        {legalCheck === 'out-of-range' && (
          <p className="rounded-lg border border-[#775c3c] bg-[#3c3021] px-3 py-2 text-[11px] text-[#ffe0a5]">
            目前日期超出已核對的法定費率涵蓋期間。
          </p>
        )}

        {hasQuote && legalMinimumReward !== null && (
          <div aria-live="polite" className={`space-y-1 rounded-xl border px-3 py-2 text-[11px] ${legalShortfall > 0
            ? 'border-[#775c3c] bg-[#3c3021] text-[#ffe0a5]'
            : 'border-border bg-background text-muted-foreground'}`}>
            <p className="flex flex-wrap justify-between gap-2 font-bold">
              <span>{legalCheck === 'fixed-only' ? '固定保障金額' : '法定基本報酬下限（試算）'}</span>
              <span className="tabular-nums">{money(legalMinimumReward)}</span>
            </p>
            {legalShortfall > 0 && <p>{evaluation.bonusKnown ? '與下限差額' : '至少低於下限'} {money(legalShortfall)}</p>}
            {legalCheck === 'fixed-only' && <p>填寫{batchCount > 1 ? '各單服務時間' : '預估時間'}後可試算時間下限。</p>}
            {batchCount > 1 && (
              <p>疊單：平台只給一個總額，法定下限是逐單分開計算後加總（每單至少 45 元）。</p>
            )}
          </div>
        )}

        {onBlacklistCheckChange && (
          <div className="space-y-1 border-t border-border pt-2">
            <Label htmlFor="blacklist-check" className="text-[11px] text-muted-foreground">黑名單檢查</Label>
            <div className="relative">
              <Input
                id="blacklist-check"
                className="h-9 pl-8 text-xs"
                placeholder="貼上地址或備註關鍵字"
                value={blacklistCheckInput ?? ''}
                onChange={(event) => onBlacklistCheckChange(event.target.value)}
              />
              <Siren className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>
            {isBlacklisted && (
              <p className="flex items-center gap-1 text-[11px] font-bold text-destructive">
                <Siren className="h-3.5 w-3.5" /> 此單位於黑名單，請勿接單
              </p>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
