import type { PowerMode } from '@/features/delivery/main/types';

export type VehicleFuelType = 'gas' | 'electric';

export interface VehicleCatalogBrand {
  brand: string;
  fuelType: VehicleFuelType;
  models: readonly string[];
  sourceUrl: string;
}

/** 常見台灣新售車系；車款名單會因年度與通路調整，未列出時可新增自訂車款。 */
export const VEHICLE_CATALOG: readonly VehicleCatalogBrand[] = [
  {
    brand: '光陽',
    fuelType: 'gas',
    models: ['GP 125', 'Dollar 125', 'Dollar 150', 'RTS R 125', 'RTS 125', 'RTS 135', 'RTS 165', 'KRV 180', 'Like 125', 'Like Colombo 150', 'Many 125', 'Nice 100', 'VJR 125', 'G6 150', 'Racing S 150', 'X-Town 300', 'Downtown 350', 'AK 550'],
    sourceUrl: 'https://www.kymco.com.tw/motor/',
  },
  {
    brand: '三陽 SYM',
    fuelType: 'gas',
    models: ['JET SR', 'JET SL', 'JET SL+', 'New DRGBT', 'CLBCU', '4MICA 125', '4MICA 150', 'Fiddle LT', 'Fiddle 125', 'Fiddle DX', '迪爵 125', '全新迪爵 125', '活力 125', 'Z1 attila', 'MMBCU', 'CRUiSYM', 'Joymax Z+', 'MAXSYM TL', 'MAXSYM GT', 'ADXTG'],
    sourceUrl: 'https://tw.sym-global.com/product',
  },
  {
    brand: '山葉 Yamaha',
    fuelType: 'gas',
    models: ['勁豪 125', 'Jog 125', 'Limi 125', 'CUXi 115', '勁戰 125', 'Cygnus Gryphus 125', 'Force 2.0', 'Augur 155', 'SMAX 155', 'XMAX 300', 'TMAX 560', 'MT-03', 'MT-07', 'YZF-R3', 'Tricity 155'],
    sourceUrl: 'https://www.yamaha-motor.com.tw/',
  },
  {
    brand: 'Honda 台灣本田',
    fuelType: 'gas',
    models: ['Dio 110', 'Scoopy', 'Lead 125', 'Forza 350', 'ADV350', 'FORZA750', 'X-ADV', 'NC750X', 'MSX GROM', 'Monkey', 'Super Cub C125', 'Rebel 500', 'CBR500R', 'CRF300L'],
    sourceUrl: 'https://moto.honda-taiwan.com.tw/motor',
  },
  {
    brand: '台鈴 Suzuki',
    fuelType: 'gas',
    models: ['SUI 125', 'Saluto 125', 'New NEX 125', 'Swish 125', 'V-STROM 250SX', 'Gixxer 250', 'Gixxer SF 250', 'DR-Z4S', 'DR-Z4SM', 'SV 650 ABS', 'V-STROM 800'],
    sourceUrl: 'https://www.suzukimotor.com.tw/products.html',
  },
  {
    brand: 'PGO',
    fuelType: 'gas',
    models: ['Spring 125', 'J-Bubu 125', 'Tigra 200', 'Ur2 Plus 125', 'Alpha Max 125', 'Bon 125'],
    sourceUrl: 'https://www.pgo.com.tw/',
  },
  {
    brand: 'Gogoro',
    fuelType: 'electric',
    models: ['VIVA', 'VIVA MIX', 'VIVA XL', 'Delight', 'EZZY', 'Luna', 'Pulse', 'SuperSport', 'CrossOver'],
    sourceUrl: 'https://www.gogoro.com/tw/',
  },
  {
    brand: 'Ionex 光陽電動車',
    fuelType: 'electric',
    models: ['MIG 9', 'i-One', 'S6', 'S7', 'Many EV'],
    sourceUrl: 'https://www.ionex.com.tw/',
  },
  {
    brand: 'eMOVING',
    fuelType: 'electric',
    models: ['EZ-R', 'EZ1', 'Shine', 'Bobe', 'Run', 'Fun'],
    sourceUrl: 'https://www.eready.com.tw/index.php',
  },
  {
    brand: 'eReady',
    fuelType: 'electric',
    models: ['Run 76 Belt', 'Run mini 70 Belt', 'Run', 'Fun'],
    sourceUrl: 'https://www.eready.com.tw/index.php',
  },
] as const;

export const getVehicleFuelType = (powerMode: PowerMode): VehicleFuelType =>
  powerMode === 'gas' ? 'gas' : 'electric';
