// Layer A's contract for Layer B profiles. Core code may only rely on what is declared here.
// Anything a profile asks for that the core cannot honour is rejected at load time
// (spec section 1 anti-goal: "halt implementation and flag the design violation").
import { z } from "zod";

const slotKey = z.string().regex(/^[a-z0-9_]{1,64}$/, "slot keys are lower_snake_case, max 64 chars");
const posHours = z.number().int().positive().max(24 * 365);
const minor = z.number().int().nonnegative();

const customFieldDef = z
  .object({
    type: z.enum(["string", "integer", "number", "boolean", "array"]),
    items: z.enum(["string", "integer", "number", "boolean"]).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    max_length: z.number().int().positive().optional(),
    required: z.boolean(),
  })
  .strict()
  .refine((f) => f.type !== "array" || f.items !== undefined, { message: "array fields must declare items" });

export const profileConfigSchema = z
  .object({
    profile_id: z.string().regex(/^[a-z0-9_]{1,64}$/),
    version: z.string().regex(/^\d+\.\d+\.\d+$/, "version must be semver MAJOR.MINOR.PATCH"),
    currency: z.string().regex(/^[A-Z]{3}$/),
    lexicon: z
      .object({
        deposit_payer: z.string().min(1),
        deposit_holder: z.string().min(1),
        subject: z.string().min(1),
        checkin_event: z.string().min(1),
        checkout_event: z.string().min(1),
      })
      .strict(),
    // The only release trigger implemented by the MVP-1 state machine.
    release_trigger: z.literal("checkout_recorded"),
    time_windows: z
      .object({
        claim_window_hours: posHours,
        payer_response_window_hours: posHours,
        mediation_sla_hours: posHours,
        auto_release_payout_sla_hours: posHours,
      })
      .strict(),
    custody_fee: z
      .object({
        model: z.literal("percentage_capped"),
        rate_bps: z.number().int().min(0).max(10_000),
        min_kobo: minor,
        max_kobo: minor,
        // Holder-borne fees would need a fee-netting payout leg that MVP-1 does not implement.
        borne_by: z.literal("deposit_payer"),
      })
      .strict()
      .refine((f) => f.min_kobo <= f.max_kobo, { message: "custody_fee.min_kobo must be <= max_kobo" }),
    feature_flags: z
      .object({
        offline_sync_enabled: z.boolean(),
        allow_multiple_claims: z.literal(false, { message: "allow_multiple_claims=true is not implemented in core v1" }),
        mileage_capture: z.literal(false, { message: "mileage_capture is not implemented in core v1" }),
        meter_readings: z.literal(false, { message: "meter_readings is not implemented in core v1" }),
        // The Silence Rule is inviolable (spec section 6): no profile may turn silence into approval.
        silence_auto_approves_claim: z.literal(false, { message: "silence may never auto-approve a claim" }),
      })
      .strict(),
    escalation_rules: z
      .object({
        senior_mediator_amount_kobo: minor,
        senior_mediator_percent_of_deposit: z.number().min(0).max(100),
      })
      .strict(),
    evidence_schema: z
      .object({
        checkin_required_slots: z.array(slotKey).min(1),
        checkout_required_slots: z.array(slotKey).min(1),
        max_video_seconds: z.number().int().positive(),
        custom_fields_schema: z.record(z.string().regex(/^[a-z0-9_]{1,64}$/), customFieldDef),
      })
      .strict(),
    // Optional per-profile data retention; platform defaults apply when absent.
    retention: z
      .object({
        evidence_months: z.number().int().min(1).max(240),
        personal_data_years: z.number().int().min(1).max(30),
      })
      .strict()
      .refine((r) => r.evidence_months <= r.personal_data_years * 12, { message: "evidence must not outlive personal data" })
      .optional(),
    claim_reason_taxonomy: z
      .array(z.object({ code: slotKey, label: z.string().min(1), requires_quote: z.boolean() }).strict())
      .min(1)
      .refine((t) => new Set(t.map((r) => r.code)).size === t.length, { message: "duplicate claim reason codes" }),
  })
  .strict();

export type ProfileConfig = z.infer<typeof profileConfigSchema>;
export type CustomFieldDef = z.infer<typeof customFieldDef>;
