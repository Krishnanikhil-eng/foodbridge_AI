export type DateLabelType =
  | "EXP"
  | "BEST_BEFORE"
  | "USE_BY"
  | "MFD"
  | "UNKNOWN"
  | "MANUAL";

export type OcrConfidence = "high" | "medium" | "low" | "manual";

export const UNIT_OPTIONS = ["pcs", "pack", "kg", "g", "L", "ml"] as const;
export type GroceryUnit = (typeof UNIT_OPTIONS)[number];

export const DISCRETE_UNITS = new Set<string>(["pcs", "pack"]);

export const LABEL_BADGES: Record<DateLabelType, string> = {
  EXP: "EXP",
  BEST_BEFORE: "Best Before",
  USE_BY: "Use By",
  MFD: "MFD (Manufactured)",
  UNKNOWN: "Unlabeled Date",
  MANUAL: "Manual Entry",
};

export function getQuantityInputProps(unit: string): {
  step: string;
  min: string;
  inputMode: "numeric" | "decimal";
} {
  if (DISCRETE_UNITS.has(unit)) {
    return { step: "1", min: "1", inputMode: "numeric" };
  }
  return { step: "any", min: "0.01", inputMode: "decimal" };
}

export function validateQuantityForUnit(
  rawValue: string | number,
  unit: string
): { valid: boolean; value?: number; error?: string } {
  const num = typeof rawValue === "number" ? rawValue : Number(String(rawValue).trim());
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, error: "Quantity must be greater than 0." };
  }
  if (num > 10000) {
    return { valid: false, error: "Quantity cannot exceed 10,000." };
  }
  const rounded = Math.round(num * 100) / 100;
  if (rounded <= 0) {
    return { valid: false, error: "Quantity must be greater than 0." };
  }
  if (DISCRETE_UNITS.has(unit)) {
    if (!Number.isInteger(rounded) || rounded < 1) {
      return {
        valid: false,
        error: `Please enter a whole number (1 or more) for "${unit}".`,
      };
    }
    return { valid: true, value: rounded };
  }
  return { valid: true, value: rounded };
}

export type BarcodeProduct = {
  barcode: string;
  found: boolean;
  source: string;
  product_name: string | null;
  brand: string | null;
  category: string | null;
  quantity_text: string | null;
  image_url: string | null;
  nutrition_summary: Record<string, unknown>;
  message: string;
};

export type ExpiryParseResult = {
  raw_text: string;
  expiry_date: string | null;
  manufactured_date: string | null;
  label_type: DateLabelType;
  confidence: "high" | "medium" | "low" | "none";
  needs_confirmation: boolean;
  precision: "day" | "month" | "none";
  candidates: string[];
  message: string;
};

export type GroceryItem = {
  id: string;
  user_id: string;
  barcode: string | null;
  product_name: string;
  brand: string | null;
  category: string | null;
  quantity: number;
  unit: string;
  image_url: string | null;
  nutrition_summary: Record<string, unknown>;
  expiry_date: string | null;
  manufactured_date: string | null;
  date_label_type: DateLabelType;
  ocr_raw_text: string | null;
  ocr_confidence: OcrConfidence;
  source: "barcode_scan" | "manual";
  status: "active" | "consumed" | "expired" | "discarded";
  notify_days_before: number;
  notification_enabled: boolean;
  days_until_expiry: number | null;
  expiry_status: "expired" | "expiring_soon" | "fresh" | "no_date";
  created_at: string;
  updated_at: string;
};
