import type { ShareFieldName, ShareMode } from "../../api";

export interface PayFieldConfig {
  name: ShareFieldName;
  id: string;
  label: string;
  defaultMode: ShareMode;
  options: ReadonlyArray<{ value: ShareMode; label: string }>;
}

const COMP_MODE_OPTIONS: ReadonlyArray<{ value: ShareMode; label: string }> = [
  { value: "HIDDEN", label: "Hidden" },
  { value: "RANGE", label: "Masked range (±10%)" },
  { value: "EXACT", label: "Exact amount" },
];

export const PAY_PASSPORT_FIELDS: readonly PayFieldConfig[] = [
  {
    name: "base",
    id: "base-mode",
    label: "Base salary",
    defaultMode: "RANGE",
    options: [
      { value: "RANGE", label: "Masked range (±10%)" },
      { value: "EXACT", label: "Exact amount" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
  {
    name: "bonus",
    id: "bonus-mode",
    label: "Bonus",
    defaultMode: "HIDDEN",
    options: COMP_MODE_OPTIONS,
  },
  {
    name: "joining_bonus",
    id: "joining-bonus-mode",
    label: "Joining bonus",
    defaultMode: "HIDDEN",
    options: COMP_MODE_OPTIONS,
  },
  {
    name: "equity",
    id: "equity-mode",
    label: "Equity / ESOP",
    defaultMode: "HIDDEN",
    options: [
      { value: "HIDDEN", label: "Hidden" },
      { value: "RANGE", label: "Masked range (±10%)" },
      { value: "EXACT", label: "Exact summary" },
    ],
  },
  {
    name: "currency",
    id: "currency-mode",
    label: "Currency code",
    defaultMode: "EXACT",
    options: [
      { value: "EXACT", label: "Exact" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
  {
    name: "frequency",
    id: "frequency-mode",
    label: "Pay frequency",
    defaultMode: "EXACT",
    options: [
      { value: "EXACT", label: "Exact" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
];

export const INITIAL_FIELD_MODES = Object.fromEntries(
  PAY_PASSPORT_FIELDS.map((field) => [field.name, field.defaultMode]),
) as Record<ShareFieldName, ShareMode>;

export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}
