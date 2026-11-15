'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  estTimeInput: string;
  onEstTimeChange: (value: string) => void;
}

const normalizeDecimalInput = (value: string) =>
  normalizeDigitChars(value).replace(/[^\d.]/g, '').match(/^\d{0,6}(?:\.\d{0,2})?/)?.[0] ?? '';

const money = (value: number) => `$${value.toFixed(2)}`;

export function OfferSummary({
  evaluation, hasQuote, placeholderRates, batchCount, tipInput, onTipChange,
  bonusInput, onBonusChange, orderTimeInputs, onOrderTimeChange,
  estTimeInput, onEstTimeChange,
}: OfferSummaryProps) {
  const { legalCheck, legalMinimumReward, legalShortfall, minuteYield, totalReward } = evaluation;
  const legalMode = legalCheck !== 'disabled';

  return (
    <Card className="mt-3 border-border bg-card">
      <CardContent className="space-y-4 p-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold">報價與基本報酬</h2>
          {evaluation.model === 'platform' ? (
            <p className="text-xs text-muted-foreground">專法計價只看服務時間（每單 45 元起、每分鐘 4.0833 元），里程與車輛成本不列入報酬。</p>
          ) : (
            placeholderRates && <p className="text-xs text-muted-foreground">里程與成本以過渡費率估算。</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="offer-minutes" className="text-xs text-muted-foreground">全趟預估時間（分）</Label>
            <Input id="offer-minutes" inputMode="decimal" value={estTimeInput}
              onChange={(event) => onEstTimeChange(normalizeDecimalInput(event.target.value))} />
          </div>
          {legalMode && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="offer-tip" className="text-xs text-muted-foreground">報價內含的小費</Label>
                <Input id="offer-tip" inputMode="decimal" value={tipInput}
                  onChange={(event) => onTipChange(normalizeDecimalInput(event.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="offer-bonus" className="text-xs text-muted-foreground">報價內含的獎金</Label>
                <Input id="offer-bonus" inputMode="decimal" value={bonusInput} placeholder="無獎金請填 0"
                  onChange={(event) => onBonusChange(normalizeDecimalInput(event.target.value))} />
              </div>
            </>
          )}
        </div>

        {legalMode && batchCount > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-muted-foreground">各單預估服務時間（接單至送達，分）</legend>
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: batchCount }, (_, index) => (
                <div key={index} className="space-y-1">
                  <Label htmlFor={`offer-order-${index}`} className="text-xs">第 {index + 1} 單</Label>
                  <Input id={`offer-order-${index}`} inputMode="decimal" value={orderTimeInputs[index] ?? ''}
                    onChange={(event) => onOrderTimeChange(index, normalizeDecimalInput(event.target.value))} />
                </div>
              ))}
            </div>
          </fieldset>
        )}

        {hasQuote && (
          <div className="space-y-2 border-t border-border pt-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-muted-foreground">{legalMode ? '報價扣除小費' : '報價'}</p>
              <p className="font-bold tabular-nums text-primary">{money(totalReward)}</p>
            </div>
            {legalMode && <p className="text-xs text-muted-foreground">{formatRewardBreakdown(evaluation)}</p>}
            {minuteYield > 0 && <p className="text-xs text-muted-foreground">預估每分鐘 {money(minuteYield)}</p>}
          </div>
        )}

        {hasQuote && evaluation.platformExpectedReward !== null && (
          <div className="space-y-1 rounded-xl border border-border bg-background px-3 py-2 text-xs">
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
          <p className="rounded-lg border border-[#775c3c] bg-[#3c3021] px-3 py-2 text-xs text-[#ffe0a5]">
            目前使用歷史規則，法定基本報酬檢查已停用。
          </p>
        )}
        {legalCheck === 'out-of-range' && (
          <p className="rounded-lg border border-[#775c3c] bg-[#3c3021] px-3 py-2 text-xs text-[#ffe0a5]">
            目前日期超出已核對的法定費率涵蓋期間。
          </p>
        )}
        {hasQuote && legalMinimumReward !== null && (
          <div aria-live="polite" className={`space-y-1 rounded-xl border px-3 py-2.5 text-xs ${legalShortfall > 0
            ? 'border-[#775c3c] bg-[#3c3021] text-[#ffe0a5]'
            : 'border-border bg-background text-muted-foreground'}`}>
            <p className="flex flex-wrap justify-between gap-2 font-bold">
              <span>{legalCheck === 'fixed-only' ? '固定保障金額' : '法定基本報酬下限（試算）'}</span>
              <span className="tabular-nums">{money(legalMinimumReward)}</span>
            </p>
            {legalShortfall > 0 && <p>{evaluation.bonusKnown ? '與下限差額' : '至少低於下限'} {money(legalShortfall)}</p>}
            {legalCheck === 'fixed-only' && <p>填寫{batchCount > 1 ? '各單服務時間' : '預估時間'}後可試算時間下限。</p>}
            {batchCount > 1 && (
              <p>
                疊單：平台只給一個總額（你看到的就是這個數字），法定下限是<b>逐單分開計算</b>後加總
                （每單至少 45 元）；報酬低於下限時可向平台確認。
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
