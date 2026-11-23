/**
 * 由 tools/emit-estimate-model.mjs 自動產生，請勿手改。
 * 來源：816 筆報酬明細（2026-08-31~2026-09-13、2026-08-17~2026-08-30、2026-10-12~2026-10-25、2026-10-26~2026-11-08）
 * 店家 371 家；收錄 88 家（樣本 ≥ 3 筆、貝氏收縮 K=5）
 * 產生時間：2026-11-23T15:27:37.973Z
 */

/** 金額帶 → 平台平均估時（僅作顯示與參考，實際估時以費率推導為主）。 */
export const FEE_BAND_TABLE: ReadonlyArray<{ label: string; minFee: number; maxFee: number; minutes: number; median: number; orders: number; p80: number; p90: number }> = [
  {
    "label": "45 元（地板）",
    "minFee": 45,
    "maxFee": 45.01,
    "minutes": 9.3,
    "median": 9,
    "orders": 252,
    "p80": 14,
    "p90": 18
  },
  {
    "label": "46–60",
    "minFee": 45.01,
    "maxFee": 60,
    "minutes": 13.5,
    "median": 13,
    "orders": 201,
    "p80": 16,
    "p90": 18
  },
  {
    "label": "60–80",
    "minFee": 60,
    "maxFee": 80,
    "minutes": 16.4,
    "median": 16,
    "orders": 238,
    "p80": 19,
    "p90": 22
  },
  {
    "label": "80–100",
    "minFee": 80,
    "maxFee": 100,
    "minutes": 20.3,
    "median": 21,
    "orders": 98,
    "p80": 24,
    "p90": 27
  },
  {
    "label": "100–130",
    "minFee": 100,
    "maxFee": 130,
    "minutes": 26.4,
    "median": 26,
    "orders": 20,
    "p80": 28,
    "p90": 28
  },
  {
    "label": "130+",
    "minFee": 130,
    "maxFee": 9999,
    "minutes": 25.5,
    "median": 19,
    "orders": 2,
    "p80": 20,
    "p90": 20
  }
] as const;

/**
 * 店家時間係數（實際 ÷ 預估，已貝氏收縮到 1.0）。
 * > 1 表示這家店比平台估時慢（拖餐或距離遠），< 1 表示比預期快。
 */
export const STORE_TIME_RATIO: Readonly<Record<string, { ratio: number; orders: number; extraMinutes: number }>> = {
  "b0qj": {
    "ratio": 0.99,
    "orders": 20,
    "extraMinutes": -0.2
  },
  "c0y8": {
    "ratio": 0.98,
    "orders": 18,
    "extraMinutes": -0.4
  },
  "b7nx": {
    "ratio": 1.24,
    "orders": 13,
    "extraMinutes": 4.3
  },
  "j6bb": {
    "ratio": 1.06,
    "orders": 12,
    "extraMinutes": 1.5
  },
  "b9cy": {
    "ratio": 0.96,
    "orders": 10,
    "extraMinutes": -0.8
  },
  "dehd": {
    "ratio": 1.05,
    "orders": 9,
    "extraMinutes": 1.1
  },
  "hmio": {
    "ratio": 1.18,
    "orders": 8,
    "extraMinutes": 3.9
  },
  "fy6m": {
    "ratio": 1.06,
    "orders": 8,
    "extraMinutes": 1.3
  },
  "xdl1": {
    "ratio": 0.97,
    "orders": 8,
    "extraMinutes": -0.4
  },
  "hlo7": {
    "ratio": 0.94,
    "orders": 8,
    "extraMinutes": -1.3
  },
  "b9kq": {
    "ratio": 0.94,
    "orders": 8,
    "extraMinutes": -1.6
  },
  "r4kr": {
    "ratio": 1.07,
    "orders": 7,
    "extraMinutes": 1.7
  },
  "f1tq": {
    "ratio": 1,
    "orders": 7,
    "extraMinutes": 0
  },
  "v7ng": {
    "ratio": 1,
    "orders": 7,
    "extraMinutes": 0
  },
  "d9al": {
    "ratio": 0.95,
    "orders": 7,
    "extraMinutes": -1
  },
  "e6yc": {
    "ratio": 1.81,
    "orders": 6,
    "extraMinutes": 12.3
  },
  "e9wt": {
    "ratio": 1.15,
    "orders": 6,
    "extraMinutes": 3.7
  },
  "b5q8": {
    "ratio": 1.13,
    "orders": 6,
    "extraMinutes": 3.2
  },
  "f1uo": {
    "ratio": 1.1,
    "orders": 6,
    "extraMinutes": 2.5
  },
  "cllj": {
    "ratio": 1.02,
    "orders": 6,
    "extraMinutes": 0.7
  },
  "d2kt": {
    "ratio": 1.02,
    "orders": 6,
    "extraMinutes": 0.5
  },
  "d68s": {
    "ratio": 1.02,
    "orders": 6,
    "extraMinutes": 0.5
  },
  "mnk9": {
    "ratio": 0.99,
    "orders": 6,
    "extraMinutes": -0.3
  },
  "jtii": {
    "ratio": 0.99,
    "orders": 6,
    "extraMinutes": -0.3
  },
  "z2l4": {
    "ratio": 0.99,
    "orders": 6,
    "extraMinutes": -0.2
  },
  "ihq2": {
    "ratio": 0.96,
    "orders": 6,
    "extraMinutes": -1
  },
  "fuoy": {
    "ratio": 0.96,
    "orders": 6,
    "extraMinutes": -1.2
  },
  "np5n": {
    "ratio": 0.94,
    "orders": 6,
    "extraMinutes": -1.5
  },
  "iyuy": {
    "ratio": 0.9,
    "orders": 6,
    "extraMinutes": -3
  },
  "ejgn": {
    "ratio": 0.89,
    "orders": 6,
    "extraMinutes": -4
  },
  "k442": {
    "ratio": 1.23,
    "orders": 5,
    "extraMinutes": 5.8
  },
  "d5nj": {
    "ratio": 1.18,
    "orders": 5,
    "extraMinutes": 6
  },
  "qcka": {
    "ratio": 1.16,
    "orders": 5,
    "extraMinutes": 3.2
  },
  "emcc": {
    "ratio": 1.14,
    "orders": 5,
    "extraMinutes": 3.4
  },
  "b2xc": {
    "ratio": 1,
    "orders": 5,
    "extraMinutes": 0
  },
  "b3vo": {
    "ratio": 0.98,
    "orders": 5,
    "extraMinutes": -0.4
  },
  "l2nm": {
    "ratio": 0.95,
    "orders": 5,
    "extraMinutes": -1.2
  },
  "nz9x": {
    "ratio": 0.93,
    "orders": 5,
    "extraMinutes": -1.8
  },
  "z180": {
    "ratio": 0.89,
    "orders": 5,
    "extraMinutes": -4
  },
  "q3io": {
    "ratio": 0.88,
    "orders": 5,
    "extraMinutes": -3.8
  },
  "e1xb": {
    "ratio": 1.17,
    "orders": 4,
    "extraMinutes": 6
  },
  "e9og": {
    "ratio": 1.16,
    "orders": 4,
    "extraMinutes": 7
  },
  "uz82": {
    "ratio": 1.16,
    "orders": 4,
    "extraMinutes": 4.3
  },
  "f6qt": {
    "ratio": 1.11,
    "orders": 4,
    "extraMinutes": 3.5
  },
  "gsh9": {
    "ratio": 1.1,
    "orders": 4,
    "extraMinutes": 2.8
  },
  "d8ps": {
    "ratio": 1.1,
    "orders": 4,
    "extraMinutes": 5.3
  },
  "b1ru": {
    "ratio": 1.08,
    "orders": 4,
    "extraMinutes": 2.3
  },
  "zjxs": {
    "ratio": 1.05,
    "orders": 4,
    "extraMinutes": 1.8
  },
  "yc2d": {
    "ratio": 1.02,
    "orders": 4,
    "extraMinutes": 0.8
  },
  "fwbo": {
    "ratio": 0.98,
    "orders": 4,
    "extraMinutes": -0.5
  },
  "v0ck": {
    "ratio": 0.98,
    "orders": 4,
    "extraMinutes": -0.5
  },
  "b2ie": {
    "ratio": 0.97,
    "orders": 4,
    "extraMinutes": -1.3
  },
  "rdfh": {
    "ratio": 0.97,
    "orders": 4,
    "extraMinutes": -1
  },
  "b0zl": {
    "ratio": 0.96,
    "orders": 4,
    "extraMinutes": -0.8
  },
  "d9sq": {
    "ratio": 0.93,
    "orders": 4,
    "extraMinutes": -2
  },
  "fjzm": {
    "ratio": 0.93,
    "orders": 4,
    "extraMinutes": -2.3
  },
  "ohmg": {
    "ratio": 0.93,
    "orders": 4,
    "extraMinutes": -3
  },
  "ev6s": {
    "ratio": 0.88,
    "orders": 4,
    "extraMinutes": -3
  },
  "ag5z": {
    "ratio": 0.8,
    "orders": 4,
    "extraMinutes": -7.3
  },
  "v9af": {
    "ratio": 1.36,
    "orders": 3,
    "extraMinutes": 12
  },
  "cdho": {
    "ratio": 1.18,
    "orders": 3,
    "extraMinutes": 8
  },
  "vsv5": {
    "ratio": 1.14,
    "orders": 3,
    "extraMinutes": 4.3
  },
  "iytk": {
    "ratio": 1.13,
    "orders": 3,
    "extraMinutes": 5
  },
  "q0zo": {
    "ratio": 1.08,
    "orders": 3,
    "extraMinutes": 2.3
  },
  "e5l2": {
    "ratio": 1.07,
    "orders": 3,
    "extraMinutes": 3.7
  },
  "d6nn": {
    "ratio": 1.04,
    "orders": 3,
    "extraMinutes": 1.7
  },
  "j0ao": {
    "ratio": 1.03,
    "orders": 3,
    "extraMinutes": 1.3
  },
  "e0j3": {
    "ratio": 1.02,
    "orders": 3,
    "extraMinutes": 0.7
  },
  "d4mg": {
    "ratio": 1.01,
    "orders": 3,
    "extraMinutes": 0.3
  },
  "r1aq": {
    "ratio": 1.01,
    "orders": 3,
    "extraMinutes": 0.3
  },
  "s0ae": {
    "ratio": 1.01,
    "orders": 3,
    "extraMinutes": 0.3
  },
  "s5p9": {
    "ratio": 1,
    "orders": 3,
    "extraMinutes": 0
  },
  "e4rl": {
    "ratio": 1,
    "orders": 3,
    "extraMinutes": 0
  },
  "b4wo": {
    "ratio": 1,
    "orders": 3,
    "extraMinutes": 0
  },
  "m0yc": {
    "ratio": 1,
    "orders": 3,
    "extraMinutes": 0
  },
  "m519": {
    "ratio": 0.99,
    "orders": 3,
    "extraMinutes": -0.3
  },
  "umdn": {
    "ratio": 0.99,
    "orders": 3,
    "extraMinutes": -0.3
  },
  "jyq7": {
    "ratio": 0.99,
    "orders": 3,
    "extraMinutes": -0.3
  },
  "pl9j": {
    "ratio": 0.99,
    "orders": 3,
    "extraMinutes": -0.3
  },
  "be3y": {
    "ratio": 0.98,
    "orders": 3,
    "extraMinutes": -1
  },
  "osnw": {
    "ratio": 0.97,
    "orders": 3,
    "extraMinutes": -1.3
  },
  "gkwn": {
    "ratio": 0.96,
    "orders": 3,
    "extraMinutes": -1.3
  },
  "e0so": {
    "ratio": 0.96,
    "orders": 3,
    "extraMinutes": -2
  },
  "ommk": {
    "ratio": 0.92,
    "orders": 3,
    "extraMinutes": -2.7
  },
  "zc7c": {
    "ratio": 0.92,
    "orders": 3,
    "extraMinutes": -3.7
  },
  "b67i": {
    "ratio": 0.91,
    "orders": 3,
    "extraMinutes": -3.7
  },
  "ol1x": {
    "ratio": 0.88,
    "orders": 3,
    "extraMinutes": -4.3
  },
  "pd9s": {
    "ratio": 0.87,
    "orders": 3,
    "extraMinutes": -5.7
  }
} as const;

/** 加單面板的常用店快捷（依樣本數排序）。 */
export const COMMON_STORES: ReadonlyArray<string> = ["b0qj","c0y8","b7nx","j6bb","b9cy","dehd","hmio","fy6m"];

/** 收縮強度與收錄門檻（顯示說明用）。 */
export const ESTIMATE_MODEL_META = { shrinkageK: 5, minOrders: 3, orders: 816, stores: 371, periods: ["2026-08-31~2026-09-13","2026-08-17~2026-08-30","2026-10-12~2026-10-25","2026-10-26~2026-11-08"], generatedAt: "2026-11-23T15:27:37.974Z" } as const;
