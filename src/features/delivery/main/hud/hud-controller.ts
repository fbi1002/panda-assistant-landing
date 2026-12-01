/**
 * HUD（懸浮 HUB）控制器：把原生端送來的動作字串，轉成可預測的意圖（intent）。
 *
 * 為什麼要獨立這一層：這個專案的 HUD 問題幾乎都不是「指令沒送到」，而是
 *   1. 同一動作被重送 → 重複完成一單（缺去重）
 *   2. web 端丟掉 payload（add_on 的 fee|count）
 *   3. 狀態前置條件不符時仍套用（例如 idle 收到 complete_delivery）
 *   4. 自動精簡 / 手動精簡的點擊行為混淆
 * 所以解析（parse）、決策（decide）、去重（dedupe）全部做成純函式，React 只負責執行。
 *
 * 動作字串格式（與原生 overlay 一致）：
 *   start_delivery:<fee>|<count>
 *   add_on:<fee>|<count>
 *   next_leg
 *   complete_delivery
 *   expand_full_hud
 */

export type HudActionKind =
  | 'start_delivery'
  | 'add_on'
  | 'next_leg'
  | 'complete_delivery'
  | 'expand_full_hud'
  | 'unknown';

export interface HudAction {
  kind: HudActionKind;
  raw: string;
  /** 金額（start_delivery / add_on 才有），已正規化為兩位小數字串。 */
  feeText?: string;
  /** 單數（start_delivery / add_on 才有），1–3。 */
  count?: number;
  /**
   * 原生送來的欄位數（3 = 舊版 `fee|count|offset`，4 = 現行 `fee|count|offset|minutes`）。
   * 舊版第三段常被誤讀成「已接單幾分鐘」，呼叫端可據此決定要不要採用。
   */
  segments?: number;
  /**
   * 逐單金額（夾單／疊單每單金額不同時使用）。
   * 動作格式：`start_delivery:53.09+61.26|2`；只有一筆時等同 `feeText`。
   */
  feeTexts?: string[];
  /**
   * 接單已過幾分鐘（start_delivery 才有，0–30）。
   * 專法的服務期間從「接單」起算，HUD 上讓使用者補填已經過的時間。
   */
  acceptOffsetMinutes?: number;
  /**
   * 整趟預估分鐘（start_delivery 才有，0 = 未填）。
   * 動作格式第 4 段：`start_delivery:105|2|0|25`（第 3 段仍是接單偏移，保留相容）。
   */
  estimatedMinutes?: number;
}

export type HudIntent =
  | {
      type: 'start_delivery';
      fee: number;
      feeText: string;
      count: number;
      acceptOffsetMinutes: number;
      /** 整趟預估分鐘；0 = HUD 沒填（由呼叫端決定預設值）。 */
      minutes: number;
      fees: number[];
    }
  | { type: 'complete_leg' }
  | { type: 'open_add_on'; feeText: string; count: number; fees: number[]; minutes: number }
  | { type: 'expand_full' }
  | { type: 'ignore'; reason: string };

export interface HudDecisionContext {
  appState: 'idle' | 'running' | 'summary';
  hasOrders: boolean;
  isLastLeg: boolean;
  autoSimplified: boolean;
}

export interface StartDeliveryDraft {
  amount: string;
  minutes: string;
  minutesSource: string;
  count: number;
}

export const ADD_ON_MIN_COUNT = 1;
export const ADD_ON_MAX_COUNT = 3;
export const HUD_ACTION_DEDUPE_WINDOW_MS = 3000;
/**
 * 預設接單偏移：外送員通常 30 秒內就把金額填完，所以服務期間起點固定往前推 30 秒，
 * 不再讓使用者選（選項反而是負擔）。
 */
export const DEFAULT_ACCEPT_OFFSET_SECONDS = 30;
/** 接單時間最多回填 30 分鐘（再久就不是同一段服務期間了）。 */
export const ACCEPT_OFFSET_MAX_MINUTES = 30;
/** 整趟預估分鐘上限（超過就不是一趟合理的外送）。 */
export const ESTIMATED_MINUTES_MAX = 180;

/** 整趟預估分鐘：0–180 的整數，非法值視為 0（= 未填）。 */
export const clampEstimatedMinutes = (value: unknown): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(ESTIMATED_MINUTES_MAX, Math.round(numeric));
};

/** 接單偏移（分鐘）：0–30，非法值視為 0。 */
export const clampAcceptOffset = (value: unknown): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(ACCEPT_OFFSET_MAX_MINUTES, Math.round(numeric));
};

const clampCount = (value: number): number => {
  if (!Number.isFinite(value)) return ADD_ON_MIN_COUNT;
  const floored = Math.floor(value);
  if (floored < ADD_ON_MIN_COUNT) return ADD_ON_MIN_COUNT;
  if (floored > ADD_ON_MAX_COUNT) return ADD_ON_MAX_COUNT;
  return floored;
};

export const parseStartDeliveryDraft = (raw: unknown): StartDeliveryDraft | null => {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const draft = value as Record<string, unknown>;
  if (draft.kind !== 'start_delivery' || typeof draft.amount !== 'string') return null;
  const count = Number(draft.count);
  return {
    amount: draft.amount,
    minutes: typeof draft.minutes === 'string' ? draft.minutes : '',
    minutesSource: typeof draft.minutesSource === 'string' ? draft.minutesSource : '',
    count: clampCount(Number.isFinite(count) ? count : ADD_ON_MIN_COUNT),
  };
};

const normalizeFeeText = (raw: string | undefined): string | null => {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value.toFixed(2);
};

/**
 * 解析原生動作字串。永不 throw：無法辨識時回 `unknown`，讓呼叫端記一筆診斷即可。
 */
export const parseHudAction = (raw: string | null | undefined): HudAction => {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { kind: 'unknown', raw: '' };

  const separatorIndex = text.indexOf(':');
  const head = separatorIndex >= 0 ? text.slice(0, separatorIndex) : text;
  const payload = separatorIndex >= 0 ? text.slice(separatorIndex + 1) : '';

  switch (head) {
    case 'start_delivery':
    case 'add_on': {
      const segmentsRaw = payload.split('|');
      const [feePart, countPart, offsetPart, minutesPart] = segmentsRaw;
      // 逐單金額以 `+` 分隔（例：53.09+61.26），單筆時就是一個值。
      const normalized = feePart.split('+').map((part) => normalizeFeeText(part));
      if (normalized.some((value) => value === null)) return { kind: 'unknown', raw: text };
      const feeTexts = normalized as string[];
      return {
        kind: head,
        raw: text,
        feeText: feeTexts[0],
        feeTexts,
        count: clampCount(Number(countPart ?? 1)),
        segments: segmentsRaw.length,
        acceptOffsetMinutes: head === 'start_delivery' ? clampAcceptOffset(offsetPart) : 0,
        // 第 4 段是「整趟預估分鐘」。add_on 也要解析：
        // 原本只給 start_delivery，HUD 夾單填的時間會被丟掉，主頁只能退回殘留值或 20 分。
        estimatedMinutes: clampEstimatedMinutes(minutesPart),
      };
    }
    case 'next_leg':
      return { kind: 'next_leg', raw: text };
    case 'complete_delivery':
      return { kind: 'complete_delivery', raw: text };
    case 'expand_full_hud':
      return { kind: 'expand_full_hud', raw: text };
    default:
      return { kind: 'unknown', raw: text };
  }
};

/**
 * 決策：這一動作在「當前狀態」下應該做什麼。
 * 前置條件不符時一律回 ignore 並附原因，不讓它半套套用。
 */
export const decideHudIntent = (action: HudAction, context: HudDecisionContext): HudIntent => {
  switch (action.kind) {
    case 'start_delivery': {
      if (context.appState === 'running') return { type: 'ignore', reason: 'already_running' };
      if (!action.feeText) return { type: 'ignore', reason: 'missing_fee' };
      return {
        type: 'start_delivery',
        fee: Number(action.feeText),
        feeText: action.feeText,
        count: action.count ?? 1,
        acceptOffsetMinutes: clampAcceptOffset(action.acceptOffsetMinutes),
        minutes: clampEstimatedMinutes(action.estimatedMinutes),
        fees: (action.feeTexts ?? [action.feeText]).map((value) => Number(value)),
      };
    }
    case 'add_on': {
      if (context.appState !== 'running' || !context.hasOrders) {
        return { type: 'ignore', reason: 'not_running' };
      }
      if (!action.feeText) return { type: 'ignore', reason: 'missing_fee' };
      return {
        type: 'open_add_on',
        feeText: action.feeText,
        count: action.count ?? 1,
        fees: (action.feeTexts ?? [action.feeText]).map((value) => Number(value)),
        // HUD 夾單若填了「預估分鐘」就帶進主頁；不帶的話主頁會用殘留值或 20 分。
        minutes: action.estimatedMinutes ?? 0,
      };
    }
    case 'next_leg': {
      if (context.appState !== 'running' || !context.hasOrders) return { type: 'ignore', reason: 'not_running' };
      if (context.isLastLeg) return { type: 'ignore', reason: 'last_leg_use_complete' };
      return { type: 'complete_leg' };
    }
    case 'complete_delivery': {
      if (context.appState !== 'running' || !context.hasOrders) return { type: 'ignore', reason: 'not_running' };
      return { type: 'complete_leg' };
    }
    case 'expand_full_hud': {
      // 手動精簡也要能「點一下展開」（規格：兩種精簡入口行為一致，不再跳回主程式）。
      return { type: 'expand_full' };
    }
    default:
      return { type: 'ignore', reason: 'unknown_action' };
  }
};

/**
 * 去重器：native 重送（ack 遺失）時，我們只套用第一次。
 * 識別碼保留最近 128 筆；舊版字串以短時間窗去重。
 */
export interface HudActionDeduper {
  accept: (raw: string, now?: number, actionId?: string) => boolean;
  droppedCount: () => number;
  acceptedCount: () => number;
  reset: () => void;
  snapshot: () => Array<{ raw: string; at: number }>;
}

export const createHudActionDeduper = (windowMs: number = HUD_ACTION_DEDUPE_WINDOW_MS): HudActionDeduper => {
  const recent = new Map<string, number>();
  const actionIds = new Set<string>();
  let dropped = 0;
  let accepted = 0;

  const prune = (now: number) => {
    for (const [key, at] of recent) {
      if (now - at > windowMs) recent.delete(key);
    }
  };

  return {
    accept: (raw: string, now: number = Date.now(), actionId?: string) => {
      const key = typeof raw === 'string' ? raw.trim() : '';
      if (!key) return false;
      prune(now);
      /*
       * 時間窗一定要跑，不能因為有 actionId 就跳過：
       * 原生 pushAction 每次都產生新的 UUID，所以 actionId 只擋得住「同一筆重送」，
       * 擋不住「使用者連點兩下」。連點時兩筆 id 不同、內容相同 → 會連跳兩站。
       * 這裡兩道都做：先看 id，再看（同內容 + 時間窗）。
       */
      if (actionId) {
        if (actionIds.has(actionId)) {
          dropped += 1;
          return false;
        }
        actionIds.add(actionId);
        const oldest = actionIds.values().next().value;
        if (actionIds.size > 128 && oldest) actionIds.delete(oldest);
      }
      const previous = recent.get(key);
      if (typeof previous === 'number' && now - previous <= windowMs) {
        dropped += 1;
        return false;
      }
      recent.set(key, now);
      accepted += 1;
      return true;
    },
    droppedCount: () => dropped,
    acceptedCount: () => accepted,
    reset: () => {
      recent.clear();
      actionIds.clear();
      dropped = 0;
      accepted = 0;
    },
    snapshot: () => Array.from(recent.entries()).map(([raw, at]) => ({ raw, at })),
  };
};

/**
 * 有效 HUD 模式：自動精簡只在使用者設定秒數且處於背景時生效；
 * 手動選「精簡」則是使用者的明確選擇，不因 expand 而還原。
 */
export const resolveEffectiveHudMode = (input: {
  mode: 'full' | 'simple';
  autoSimplified: boolean;
}): 'full' | 'simple' => {
  if (input.mode === 'simple') return 'simple';
  return input.autoSimplified ? 'simple' : 'full';
};

/**
 * 自動精簡應該何時觸發：只有「完整版 + 有設定秒數 + 目前在背景」才排程。
 */
export const shouldScheduleAutoSimplify = (input: {
  hudEnabled: boolean;
  mode: 'full' | 'simple';
  autoSimplifySeconds: number;
  isBackground: boolean;
}): boolean =>
  input.hudEnabled && input.mode === 'full' && input.autoSimplifySeconds > 0 && input.isBackground;

/** 除錯面板用的一行摘要。 */
export const describeHudStatus = (input: {
  native: boolean;
  enabled: boolean;
  mode: 'full' | 'simple';
  autoSimplified: boolean;
  accepted: number;
  dropped: number;
  lastRaw: string;
  lastIntent: string;
}): string => {
  const flags = [
    input.native ? 'native' : 'web',
    input.enabled ? 'hud:on' : 'hud:off',
    `mode:${input.mode}`,
    input.autoSimplified ? 'auto-simple' : 'manual',
    `ok:${input.accepted}`,
    `dup:${input.dropped}`,
    input.lastIntent || 'idle',
    input.lastRaw ? `last:${input.lastRaw}` : 'last:-',
  ];
  return flags.join(' | ');
};
