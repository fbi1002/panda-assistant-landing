'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Bike, Fuel, Plus, Trash2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import {
  calcVehicleMonthlyConsumablesCost,
  createDefaultVehicle,
  getVehicleDisplayName,
  getVehicleMaintenanceItemDefaults,
} from '@/features/delivery/main/lib/settings-utils';
import { getVehicleFuelType, VEHICLE_CATALOG, type VehicleFuelType } from '@/features/delivery/main/lib/vehicle-catalog';
import type { PowerMode, VehicleId, VehicleMaintenanceItem, VehicleProfile } from '@/features/delivery/main/types';

interface VehicleMaintenanceViewProps {
  vehicles: VehicleProfile[];
  activeVehicleId: VehicleId;
  vehicleVariableCostPerKm: number;
  onChangeActiveVehicle: (id: VehicleId) => void;
  onAddVehicle: (vehicle: VehicleProfile) => void;
  onUpdateVehicle: (id: VehicleId, patch: Partial<VehicleProfile>) => void;
}

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));
const isMaintenanceItemEnabled = (item: VehicleMaintenanceItem) =>
  item.enabled ?? (item.custom === true || item.replacementCost > 0 || item.intervalMonths > 0);

const makeVehicleId = (vehicles: VehicleProfile[], brand: string, model: string) => {
  const slug = `${brand}-${model}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom';
  let suffix = 1;
  let id = `vehicle-${slug}`;
  while (vehicles.some((vehicle) => vehicle.id === id)) {
    suffix += 1;
    id = `vehicle-${slug}-${suffix}`;
  }
  return id;
};

const numberValue = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

export const VehicleMaintenanceView = ({
  vehicles,
  activeVehicleId,
  vehicleVariableCostPerKm,
  onChangeActiveVehicle,
  onAddVehicle,
  onUpdateVehicle,
}: VehicleMaintenanceViewProps) => {
  const activeVehicle = vehicles.find((vehicle) => vehicle.id === activeVehicleId) ?? vehicles[0] ?? null;
  const [fuelType, setFuelType] = useState<VehicleFuelType>(() =>
    getVehicleFuelType(activeVehicle?.powerMode ?? 'gas')
  );
  const [brand, setBrand] = useState(activeVehicle?.brand ?? '');
  const [model, setModel] = useState(activeVehicle?.model ?? '');
  const [customBrand, setCustomBrand] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [maintenanceItemToAdd, setMaintenanceItemToAdd] = useState('');
  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [expandedMaintenanceItemId, setExpandedMaintenanceItemId] = useState('');

  useEffect(() => {
    if (!activeVehicle) return;
    setFuelType(getVehicleFuelType(activeVehicle.powerMode));
    setBrand(activeVehicle.brand);
    setModel(activeVehicle.model);
  }, [activeVehicle]);

  useEffect(() => {
    setExpandedMaintenanceItemId('');
  }, [activeVehicle?.id]);

  const catalogBrands = useMemo(
    () => VEHICLE_CATALOG.filter((entry) => entry.fuelType === fuelType),
    [fuelType]
  );
  const brandOptions = useMemo(
    () => unique([
      ...catalogBrands.map((entry) => entry.brand),
      ...vehicles
        .filter((vehicle) => getVehicleFuelType(vehicle.powerMode) === fuelType)
        .map((vehicle) => vehicle.brand),
    ]).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
    [catalogBrands, fuelType, vehicles]
  );
  const modelOptions = useMemo(
    () => unique([
      ...catalogBrands.find((entry) => entry.brand === brand)?.models ?? [],
      ...vehicles
        .filter((vehicle) => vehicle.brand === brand && getVehicleFuelType(vehicle.powerMode) === fuelType)
        .map((vehicle) => vehicle.model),
    ]).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
    [brand, catalogBrands, fuelType, vehicles]
  );
  const brandSourceUrl = catalogBrands.find((entry) => entry.brand === brand)?.sourceUrl;
  const isActiveSelection = activeVehicle !== null
    && activeVehicle.brand === brand
    && activeVehicle.model === model
    && getVehicleFuelType(activeVehicle.powerMode) === fuelType;

  const chooseModel = (nextModel: string) => {
    setModel(nextModel);
    const saved = vehicles.find(
      (vehicle) => vehicle.brand === brand
        && vehicle.model === nextModel
        && getVehicleFuelType(vehicle.powerMode) === fuelType
    );
    if (saved) {
      onChangeActiveVehicle(saved.id);
      return;
    }

    const powerMode: PowerMode = fuelType === 'gas' ? 'gas' : 'ev_flat';
    const vehicle = createDefaultVehicle(makeVehicleId(vehicles, brand, nextModel), powerMode, brand, nextModel);
    onAddVehicle(vehicle);
    setShowCustomForm(false);
  };

  const addCustomVehicle = () => {
    const nextBrand = customBrand.trim();
    const nextModel = customModel.trim();
    if (!nextBrand || !nextModel) return;
    const existing = vehicles.find(
      (vehicle) => vehicle.brand === nextBrand
        && vehicle.model === nextModel
        && getVehicleFuelType(vehicle.powerMode) === fuelType
    );
    if (existing) {
      onChangeActiveVehicle(existing.id);
    } else {
      const powerMode: PowerMode = fuelType === 'gas' ? 'gas' : 'ev_flat';
      onAddVehicle(createDefaultVehicle(makeVehicleId(vehicles, nextBrand, nextModel), powerMode, nextBrand, nextModel));
    }
    setBrand(nextBrand);
    setModel(nextModel);
    setCustomBrand('');
    setCustomModel('');
    setShowCustomForm(false);
  };

  const updateCost = (patch: Partial<VehicleProfile>) => {
    if (activeVehicle) onUpdateVehicle(activeVehicle.id, patch);
  };
  const maintenanceItems = activeVehicle
    ? activeVehicle.maintenanceItems ?? getVehicleMaintenanceItemDefaults(activeVehicle.powerMode)
    : [];
  const selectedMaintenanceItems = maintenanceItems.filter(isMaintenanceItemEnabled);
  const hasCustomMaintenanceItem = selectedMaintenanceItems.some((item) => item.custom);
  const maintenanceItemOptions = activeVehicle
    ? getVehicleMaintenanceItemDefaults(activeVehicle.powerMode).filter(
      (option) => !maintenanceItems.some((item) => item.id === option.id && isMaintenanceItemEnabled(item))
    )
    : [];
  const monthlyConsumablesEstimate = calcVehicleMonthlyConsumablesCost(
    activeVehicle ? { ...activeVehicle, maintenanceItems } : null
  );
  const updateMaintenanceItems = (items: VehicleMaintenanceItem[]) =>
    updateCost({ maintenanceItems: items });
  const updateMaintenanceItem = (itemId: string, patch: Partial<VehicleMaintenanceItem>) =>
    updateMaintenanceItems(maintenanceItems.map((item) => item.id === itemId
      ? { ...item, ...patch, enabled: true }
      : item));
  const addCatalogMaintenanceItem = (itemId: string) => {
    const template = getVehicleMaintenanceItemDefaults(activeVehicle?.powerMode ?? 'gas')
      .find((item) => item.id === itemId);
    if (!template) return;
    const existing = maintenanceItems.some((item) => item.id === itemId)
      ? maintenanceItems.map((item) => item.id === itemId ? { ...item, enabled: true } : item)
      : [...maintenanceItems, { ...template, enabled: true }];
    updateMaintenanceItems(existing);
    setExpandedMaintenanceItemId(itemId);
  };
  const addMaintenanceItem = () => {
    const name = customItemName.trim();
    if (!name || hasCustomMaintenanceItem) return;
    let id = `custom-${Date.now().toString(36)}`;
    while (maintenanceItems.some((item) => item.id === id)) id = `custom-${id}`;
    updateMaintenanceItems([
      ...maintenanceItems,
      { id, name, enabled: true, replacementCost: 0, intervalMonths: 0, custom: true },
    ]);
    setExpandedMaintenanceItemId(id);
    setCustomItemName('');
  };

  return (
    <div className="space-y-3 pb-4">
      <Card className="overflow-hidden border-primary/20 bg-card/90">
        <CardHeader className="space-y-1 p-4 pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-black">
            <Bike className="h-4 w-4 text-primary" /> 車輛與維護成本
          </CardTitle>
          <CardDescription className="text-xs">
            先選油車或電車，再依序選品牌和車款；找不到的車款可自行新增。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 p-4 pt-0">
          <div className="grid grid-cols-2 gap-2">
            {([
              { value: 'gas' as const, label: '油車', Icon: Fuel },
              { value: 'electric' as const, label: '電車', Icon: Zap },
            ]).map(({ value, label, Icon }) => (
              <Button
                key={value}
                type="button"
                variant={fuelType === value ? 'default' : 'outline'}
                className="h-11 rounded-xl font-bold"
                onClick={() => {
                  setFuelType(value);
                  setBrand('');
                  setModel('');
                }}
              >
                <Icon className="mr-2 h-4 w-4" />{label}
              </Button>
            ))}
          </div>

          {brandSourceUrl && (
            <a
              href={brandSourceUrl}
              target="_blank"
              rel="noreferrer"
              className="block text-center text-[11px] text-primary underline-offset-4 hover:underline"
            >
              查看{brand}官方車款資訊
            </a>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="vehicle-brand">品牌</Label>
              <Select
                value={brand || undefined}
                onValueChange={(value) => {
                  setBrand(value);
                  setModel('');
                }}
              >
                <SelectTrigger id="vehicle-brand" className="h-11">
                  <SelectValue placeholder="選擇品牌" />
                </SelectTrigger>
                <SelectContent>
                  {brandOptions.map((option) => (
                    <SelectItem key={option} value={option}>{option}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vehicle-model">型號</Label>
              <Select value={model || undefined} onValueChange={chooseModel} disabled={!brand}>
                <SelectTrigger id="vehicle-model" className="h-11">
                  <SelectValue placeholder={brand ? '選擇型號' : '請先選品牌'} />
                </SelectTrigger>
                <SelectContent>
                  {modelOptions.map((option) => (
                    <SelectItem key={option} value={option}>{option}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="h-10 w-full rounded-xl"
            onClick={() => setShowCustomForm((shown) => !shown)}
          >
            <Plus className="mr-2 h-4 w-4" />自訂品牌或型號
          </Button>
          {showCustomForm && (
            <div className="space-y-3 rounded-xl border border-dashed p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="custom-vehicle-brand">品牌名稱</Label>
                  <Input id="custom-vehicle-brand" value={customBrand} onChange={(event) => setCustomBrand(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="custom-vehicle-model">型號名稱</Label>
                  <Input id="custom-vehicle-model" value={customModel} onChange={(event) => setCustomModel(event.target.value)} />
                </div>
              </div>
              <Button
                type="button"
                className="h-10 w-full rounded-xl font-bold"
                disabled={!customBrand.trim() || !customModel.trim()}
                onClick={addCustomVehicle}
              >
                新增並設為目前車輛
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {activeVehicle && isActiveSelection ? (
        <Card className="border-primary/15 bg-card/90">
          <CardHeader className="space-y-1 p-4 pb-2">
            <CardTitle className="text-base font-black">{getVehicleDisplayName(activeVehicle)}</CardTitle>
            <CardDescription className="text-xs">
              每公里變動成本估算 ${vehicleVariableCostPerKm.toFixed(2)}；套用於新建立的配送戰績。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-2">
            {fuelType === 'gas' ? (
              <div className="grid grid-cols-2 gap-3">
                <CostInput
                  id="vehicle-gas-price"
                  label="油價（元／公升）"
                  value={activeVehicle.gasPricePerL}
                  step="0.1"
                  onChange={(value) => updateCost({ gasPricePerL: value })}
                />
                <CostInput
                  id="vehicle-gas-efficiency"
                  label="平均油耗（公里／公升）"
                  value={activeVehicle.gasKmPerL}
                  step="0.1"
                  onChange={(value) => updateCost({ gasKmPerL: value })}
                />
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="vehicle-ev-plan">電車能源方案</Label>
                  <Select
                    value={activeVehicle.powerMode === 'ev_metered' ? 'ev_metered' : 'ev_flat'}
                    onValueChange={(value) => updateCost({ powerMode: value as PowerMode })}
                  >
                    <SelectTrigger id="vehicle-ev-plan" className="h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ev_flat">月租／換電方案</SelectItem>
                      <SelectItem value="ev_metered">按量付費／自充</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    月租方案每公里只估耗材；按量方案會加計電池或能源成本。
                  </p>
                </div>
                {activeVehicle.powerMode === 'ev_metered' && (
                  <CostInput
                    id="vehicle-battery-cost"
                    label="能源成本（元／公里）"
                    value={activeVehicle.batteryCostPerKm}
                    step="0.01"
                    onChange={(value) => updateCost({ batteryCostPerKm: value })}
                  />
                )}
                <CostInput
                  id="vehicle-monthly-fixed-cost"
                  label={activeVehicle.powerMode === 'ev_flat' ? '月租／固定費（元／月）' : '固定費（元／月）'}
                  value={activeVehicle.monthlyFixedCost}
                  step="1"
                  onChange={(value) => updateCost({ monthlyFixedCost: value })}
                />
              </>
            )}

            <CostInput
              id="vehicle-consumable-cost"
              label="耗材保養（元／公里）"
              value={activeVehicle.consumableCostPerKm}
              step="0.01"
              onChange={(value) => updateCost({ consumableCostPerKm: value })}
            />
            <div className="rounded-xl border border-primary/15 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground">
              {fuelType === 'gas'
                ? '油車估算公式：油價 ÷ 平均油耗 ＋ 耗材成本。'
                : activeVehicle.powerMode === 'ev_flat'
                  ? '電車月租方案：每公里耗材成本另計，月租費不會自動分攤進每日戰績。'
                  : '電車按量方案：能源成本 ＋ 耗材成本；固定月費與每公里成本分開記錄。'}
              {' '}月維護支出可在戰績頁另外登記，避免重複扣算。
            </div>
            <section className="space-y-3 rounded-xl border border-border/70 bg-background/50 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">定期更換消耗品</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    設定單次更換費用與週期，換算每月預算；未設定週期的項目不列入估算。
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[10px] text-muted-foreground">預估月均</p>
                  <p className="text-sm font-black tabular-nums text-primary">
                    ${monthlyConsumablesEstimate.toFixed(2)}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>已加入項目</span>
                <span>{selectedMaintenanceItems.length} 項</span>
              </div>
              <div className="space-y-2">
                {selectedMaintenanceItems.length === 0 && (
                  <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                    尚未新增項目，請從下拉選單選擇要估算的消耗品。
                  </p>
                )}
                {selectedMaintenanceItems.length > 0 && (
                  <Accordion
                    type="single"
                    collapsible
                    value={expandedMaintenanceItemId}
                    onValueChange={setExpandedMaintenanceItemId}
                    className="space-y-2"
                  >
                    {selectedMaintenanceItems.map((item) => {
                      const monthlyCost = item.replacementCost > 0 && item.intervalMonths > 0
                        ? item.replacementCost / item.intervalMonths
                        : null;
                      return (
                        <AccordionItem
                          key={item.id}
                          value={item.id}
                          className="rounded-lg border border-border/60 px-2.5"
                        >
                          <div className="flex items-center gap-1">
                            <AccordionTrigger className="min-w-0 py-2 text-left text-xs font-semibold hover:no-underline">
                              <div className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-2">
                                <span className="truncate">{item.name}</span>
                                <span className="shrink-0 text-[10px] font-normal text-muted-foreground">
                                  {monthlyCost === null ? '尚未設定' : `$${monthlyCost.toFixed(2)}／月`}
                                </span>
                              </div>
                            </AccordionTrigger>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 shrink-0 text-muted-foreground"
                              aria-label={`${item.custom ? '刪除' : '移除'}${item.name}`}
                              onClick={() => {
                                if (item.custom) {
                                  updateMaintenanceItems(maintenanceItems.filter((entry) => entry.id !== item.id));
                                } else {
                                  updateMaintenanceItems(maintenanceItems.map((entry) =>
                                    entry.id === item.id ? { ...entry, enabled: false } : entry
                                  ));
                                }
                                setExpandedMaintenanceItemId((current) => current === item.id ? '' : current);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                          <AccordionContent className="pb-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label htmlFor={`maintenance-cost-${item.id}`} className="text-[10px] text-muted-foreground">
                                  單次更換費用（元）
                                </Label>
                                <Input
                                  id={`maintenance-cost-${item.id}`}
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  step="1"
                                  className="h-9 text-xs"
                                  value={String(item.replacementCost)}
                                  onChange={(event) => updateMaintenanceItem(item.id, {
                                    replacementCost: numberValue(event.target.value),
                                  })}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label htmlFor={`maintenance-interval-${item.id}`} className="text-[10px] text-muted-foreground">
                                  更換週期（月）
                                </Label>
                                <Input
                                  id={`maintenance-interval-${item.id}`}
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  step="0.5"
                                  className="h-9 text-xs"
                                  value={item.intervalMonths > 0 ? String(item.intervalMonths) : ''}
                                  placeholder="未設定"
                                  onChange={(event) => updateMaintenanceItem(item.id, {
                                    intervalMonths: numberValue(event.target.value),
                                  })}
                                />
                              </div>
                            </div>
                          </AccordionContent>
                        </AccordionItem>
                      );
                    })}
                  </Accordion>
                )}
              </div>
              <Select
                value={maintenanceItemToAdd || undefined}
                onValueChange={(value) => {
                  setMaintenanceItemToAdd('');
                  if (value === 'custom') {
                    setShowCustomItemForm(true);
                  } else {
                    addCatalogMaintenanceItem(value);
                  }
                }}
              >
                <SelectTrigger aria-label="新增定期消耗品" className="h-10 w-full">
                  <SelectValue placeholder="選擇要新增的消耗品" />
                </SelectTrigger>
                <SelectContent>
                  {maintenanceItemOptions.map((item) => (
                    <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                  ))}
                  <SelectItem value="custom" disabled={hasCustomMaintenanceItem}>
                    {hasCustomMaintenanceItem ? '自訂耗材（已達 1 項上限）' : '自訂其他消耗品（限 1 項）'}
                  </SelectItem>
                </SelectContent>
              </Select>
              {hasCustomMaintenanceItem && (
                <p className="text-[10px] text-muted-foreground">移除目前的自訂耗材後，即可新增另一項。</p>
              )}
              {showCustomItemForm && (
                <div className="flex gap-2">
                  <Input
                    aria-label="新增自訂消耗品"
                    placeholder="自訂消耗品名稱"
                    value={customItemName}
                    onChange={(event) => setCustomItemName(event.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0"
                    disabled={!customItemName.trim()}
                    onClick={() => {
                      addMaintenanceItem();
                      setShowCustomItemForm(false);
                    }}
                  >
                    <Plus className="mr-1 h-4 w-4" />新增
                  </Button>
                </div>
              )}
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                月均估算 = 單次費用 ÷ 更換週期（月）。只供預算參考，不會自動扣除月淨利；實際支出仍在戰績頁登記。
              </p>
            </section>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-dashed bg-card/50">
          <CardContent className="flex items-center gap-3 p-4 text-sm text-muted-foreground">
            <Bike className="h-5 w-5 shrink-0 text-primary" />
            選擇品牌與車款後，即可編輯該車輛的維護成本。
          </CardContent>
        </Card>
      )}
    </div>
  );
};

interface CostInputProps {
  id: string;
  label: string;
  value: number;
  step: string;
  onChange: (value: number) => void;
}

const CostInput = ({ id, label, value, step, onChange }: CostInputProps) => (
  <div className="space-y-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min="0"
      step={step}
      value={String(value)}
      onChange={(event) => onChange(numberValue(event.target.value))}
    />
  </div>
);
