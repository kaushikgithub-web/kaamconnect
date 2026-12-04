export type KycRiskTier = "STANDARD" | "HIGH_LIABILITY";

export const KYC_REJECTION_CODES = [
  "DOC_EXPIRED",
  "DOC_UNREADABLE",
  "NAME_MISMATCH",
  "INVALID_DOC_TYPE",
  "SUSPECTED_TAMPERING",
  "TRADE_CERT_INSUFFICIENT",
  "ADDRESS_OUT_OF_BOUNDS",
  "DUPLICATE_IDENTITY",
] as const;

export type KycRejectionCode = (typeof KYC_REJECTION_CODES)[number];

/**
 * Explicit allowlist of Standard-Risk service slugs from Batch 2D-A Risk Matrix.
 * Any service not explicitly listed as STANDARD fails closed as HIGH_LIABILITY
 * (requiring Four-Eyes Stage 1 + Stage 2 approval).
 */
const STANDARD_RISK_SLUGS = new Set<string>([
  "faucet-tap-shower-repair",
  "drain-sink-unblocking",
  "light-fixture-ceiling-fan-fitting",
  "switchboard-socket-replacement",
  "refrigerator-washing-machine-repair",
  "door-lock-handle-installation",
  "door-lock-handle-repair",
  "wall-plastering-floor-tiling",
]);

const HIGH_LIABILITY_SLUGS = new Set<string>([
  "pressurized-main-pipeline-works",
  "commercial-booster-pump-installation",
  "main-distribution-board-3-phase",
  "main-distribution-board-db",
  "solar-inverter-grid-tie-in",
  "lpg-gas-stove-pipeline-maintenance",
  "structural-roof-truss-framing",
  "load-bearing-wall-demolition-beams",
  "load-bearing-wall-alteration",
]);

/**
 * Classify a service's KYC risk tier.
 * Fails closed to HIGH_LIABILITY when missing, unknown, or ambiguous.
 */
export function classifyServiceRisk(service: {
  slug?: string | null;
  nameEn?: string | null;
} | null | undefined): {
  riskTier: KycRiskTier;
  requiresFourEyes: boolean;
  classificationSource: "EXPLICIT_STANDARD" | "EXPLICIT_HIGH_LIABILITY" | "FAIL_CLOSED_UNKNOWN";
} {
  if (!service || !service.slug) {
    return {
      riskTier: "HIGH_LIABILITY",
      requiresFourEyes: true,
      classificationSource: "FAIL_CLOSED_UNKNOWN",
    };
  }

  const normalizedSlug = service.slug.trim().toLowerCase();

  if (HIGH_LIABILITY_SLUGS.has(normalizedSlug)) {
    return {
      riskTier: "HIGH_LIABILITY",
      requiresFourEyes: true,
      classificationSource: "EXPLICIT_HIGH_LIABILITY",
    };
  }

  if (STANDARD_RISK_SLUGS.has(normalizedSlug)) {
    return {
      riskTier: "STANDARD",
      requiresFourEyes: false,
      classificationSource: "EXPLICIT_STANDARD",
    };
  }

  return {
    riskTier: "HIGH_LIABILITY",
    requiresFourEyes: true,
    classificationSource: "FAIL_CLOSED_UNKNOWN",
  };
}

/**
 * Classify a provider's overall dossier risk across all mapped services.
 * If the provider has 0 mapped services or any unknown/high-liability service,
 * fails closed to HIGH_LIABILITY (Four-Eyes required).
 */
export function classifyProviderDossierRisk(
  services: Array<{ slug?: string | null; nameEn?: string | null }>
): {
  riskTier: KycRiskTier;
  requiresFourEyes: boolean;
} {
  if (!services || services.length === 0) {
    return { riskTier: "HIGH_LIABILITY", requiresFourEyes: true };
  }

  for (const svc of services) {
    if (classifyServiceRisk(svc).requiresFourEyes) {
      return { riskTier: "HIGH_LIABILITY", requiresFourEyes: true };
    }
  }

  return { riskTier: "STANDARD", requiresFourEyes: false };
}
