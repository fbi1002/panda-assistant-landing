import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcVehicleMonthlyConsumablesCost,
  getVehicleMaintenanceItemDefaults,
  isVehicleId,
  normalizeVehicleId,
  normalizeVehicleProfile,
} from '@/features/delivery/main/lib/settings-utils';
import { getVehicleFuelType, VEHICLE_CATALOG } from '@/features/delivery/main/lib/vehicle-catalog';

test('custom vehicle identifiers survive normalization and missing identifiers are repaired', () => {
  const custom = normalizeVehicleProfile({
    id: 'vehicle-custom-pgo-tigra',
    brand: 'PGO',
    model: 'Tigra',
    powerMode: 'gas',
  }, 4);

  assert.equal(isVehicleId(custom.id), true);
  assert.equal(normalizeVehicleId(custom.id), 'vehicle-custom-pgo-tigra');
  assert.equal(custom.id, 'vehicle-custom-pgo-tigra');
  assert.equal(normalizeVehicleProfile({ brand: '自訂品牌', model: '自訂車款' }, 4).id, 'vehicle-import-5');
});

test('vehicle catalog groups electric models separately from gas models', () => {
  assert.ok(VEHICLE_CATALOG.some((brand) => brand.fuelType === 'gas' && brand.models.includes('GP 125')));
  assert.ok(VEHICLE_CATALOG.some((brand) => brand.fuelType === 'electric' && brand.models.includes('MIG 9')));
  assert.equal(getVehicleFuelType('ev_metered'), 'electric');
  assert.equal(getVehicleFuelType('gas'), 'gas');
});

test('maintenance consumables are powertrain-specific and produce a monthly estimate', () => {
  const gasItems = getVehicleMaintenanceItemDefaults('gas');
  const evItems = getVehicleMaintenanceItemDefaults('ev_flat');
  assert.ok(gasItems.some((item) => item.id === 'engine-oil'));
  assert.ok(!evItems.some((item) => item.id === 'engine-oil'));
  assert.ok(evItems.some((item) => item.id === 'brake-pads'));

  const vehicle = normalizeVehicleProfile({
    id: 'my-electric-scooter',
    brand: 'Custom',
    model: 'E1',
    powerMode: 'ev_flat',
    maintenanceItems: [
      { id: 'tires', name: '輪胎', replacementCost: 2400, intervalMonths: 12 },
      { id: 'custom-wash', name: '清潔保養', replacementCost: 300, intervalMonths: 3, custom: true },
    ],
  }, 0);
  assert.equal(calcVehicleMonthlyConsumablesCost(vehicle), 300);
  assert.ok(vehicle.maintenanceItems?.some((item) => item.id === 'brake-pads'));
  assert.ok(vehicle.maintenanceItems?.some((item) => item.id === 'custom-wash'));
});
