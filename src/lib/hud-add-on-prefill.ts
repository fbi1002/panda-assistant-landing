import { parseHudAddOnPayload as parseHudAddOnPayloadFromRunUtils } from "@/features/delivery/main/lib/run-utils";

export const parseHudAddOnPayload = (payload?: string | null) =>
  parseHudAddOnPayloadFromRunUtils(payload);

export const shouldUseHudAddOnPrefill = (initialFee?: string | null) => {
  const normalized = typeof initialFee === "string" ? initialFee.trim() : "";
  if (!normalized) return false;
  const numeric = Number(normalized);
  return Number.isFinite(numeric) && numeric > 0;
};