import { ValidationError } from "../errors";
import type { CustomFieldDef, ProfileConfig } from "./schema";

/**
 * Validates inspection custom fields against the pinned profile's custom_fields_schema.
 * `enforceRequired` is true for the opening inspection, where the profile's baseline facts are
 * captured; the closing inspection may restate any field but is only type-checked.
 */
export function validateCustomFields(
  profile: ProfileConfig,
  input: unknown,
  enforceRequired: boolean,
): Record<string, unknown> {
  const schema = profile.evidence_schema.custom_fields_schema;
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) throw new ValidationError("custom_fields must be an object");
  const values = input as Record<string, unknown>;
  const errors: { field: string; message: string }[] = [];

  for (const key of Object.keys(values)) {
    if (!(key in schema)) errors.push({ field: key, message: "unknown field for this profile" });
  }
  for (const [key, def] of Object.entries(schema)) {
    const v = values[key];
    if (v === undefined || v === null) {
      if (def.required && enforceRequired) errors.push({ field: key, message: "required" });
      continue;
    }
    const msg = checkValue(def, v);
    if (msg) errors.push({ field: key, message: msg });
  }
  if (errors.length) throw new ValidationError("custom_fields failed profile validation", errors);
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null));
}

function checkScalar(type: string, v: unknown, def: CustomFieldDef): string | null {
  switch (type) {
    case "string":
      if (typeof v !== "string") return "must be a string";
      if (def.max_length !== undefined && v.length > def.max_length) return `must be at most ${def.max_length} chars`;
      return null;
    case "integer":
      if (typeof v !== "number" || !Number.isInteger(v)) return "must be an integer";
      break;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) return "must be a number";
      break;
    case "boolean":
      return typeof v === "boolean" ? null : "must be a boolean";
  }
  const n = v as number;
  if (def.minimum !== undefined && n < def.minimum) return `must be >= ${def.minimum}`;
  if (def.maximum !== undefined && n > def.maximum) return `must be <= ${def.maximum}`;
  return null;
}

function checkValue(def: CustomFieldDef, v: unknown): string | null {
  if (def.type !== "array") return checkScalar(def.type, v, def);
  if (!Array.isArray(v)) return "must be an array";
  if (v.length > 100) return "too many items (max 100)";
  for (const item of v) {
    const m = checkScalar(def.items!, item, { ...def, minimum: undefined, maximum: undefined });
    if (m) return `items ${m}`;
  }
  return null;
}
