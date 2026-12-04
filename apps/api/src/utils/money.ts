import { Prisma } from "@prisma/client";
import { AppError } from "../types";

export const ROUNDING_POLICY = "HALF_EVEN" as const;

/**
 * Convert a decimal currency string, integer, or Prisma.Decimal into integer minor units (paise).
 * Uses deterministic string parsing — never floating-point multiplication.
 */
export function decimalToPaise(value: string | number | Prisma.Decimal): number {
  const raw =
    typeof value === "string"
      ? value.trim()
      : typeof value === "number"
        ? value.toString()
        : value.toFixed(2);

  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    throw new AppError(`Invalid monetary amount format: ${raw}`, 400, "INVALID_MONEY_FORMAT");
  }

  const isNegative = Boolean(match[1]);
  const wholePart = BigInt(match[2]);
  const fracRaw = match[3] ?? "";
  if (fracRaw.length > 2) {
    // Allow trailing zeros like "100.500" -> reject non-zero sub-paisa precision
    const extra = fracRaw.slice(2);
    if (!/^0+$/.test(extra)) {
      throw new AppError(
        `Monetary amount has sub-paisa precision: ${raw}`,
        400,
        "SUB_PAISA_PRECISION_UNSUPPORTED"
      );
    }
  }
  const fracPadded = fracRaw.slice(0, 2).padEnd(2, "0");
  const total = wholePart * 100n + BigInt(fracPadded);
  const signed = isNegative ? -total : total;

  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new AppError("Monetary amount out of integer range.", 400, "MONEY_OVERFLOW");
  }

  return Number(signed);
}

/**
 * Convert a percentage (e.g. 10.00 or "12.5") into integer basis points (100 bps = 1.00%).
 * Valid range: 0..10000.
 */
export function percentToBps(value: string | number | Prisma.Decimal): number {
  const raw =
    typeof value === "string"
      ? value.trim()
      : typeof value === "number"
        ? value.toString()
        : value.toFixed(2);

  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    throw new AppError(`Invalid percentage format: ${raw}`, 400, "INVALID_PERCENTAGE_FORMAT");
  }

  const whole = BigInt(match[1]);
  const fracRaw = match[2] ?? "";
  if (fracRaw.length > 2 && !/^0+$/.test(fracRaw.slice(2))) {
    throw new AppError(
      `Percentage has finer precision than 0.01% (1 bps): ${raw}`,
      400,
      "SUB_BPS_PRECISION_UNSUPPORTED"
    );
  }
  const bps = Number(whole * 100n + BigInt(fracRaw.slice(0, 2).padEnd(2, "0")));
  if (bps < 0 || bps > 10000) {
    throw new AppError(
      `Commission percentage must be between 0.00% and 100.00% (got ${raw})`,
      400,
      "COMMISSION_RATE_OUT_OF_RANGE"
    );
  }
  return bps;
}

/**
 * Format integer paise into a 2-decimal INR string (e.g. 12345 -> "123.45").
 */
export function paiseToDecimalString(paise: number): string {
  if (!Number.isInteger(paise)) {
    throw new AppError("Paise value must be an integer.", 400, "NON_INTEGER_PAISE");
  }
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

/**
 * Format integer basis points (e.g. 1250) into 2-decimal percentage string ("12.50").
 */
export function bpsToPercentString(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new AppError("Basis points must be an integer in 0..10000.", 400, "INVALID_BPS");
  }
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100).padStart(2, "0");
  return `${whole}.${frac}`;
}

/**
 * Deterministic Banker's rounding (round half to even) for positive integer division.
 */
export function divideRoundHalfEven(numerator: bigint, divisor: bigint): number {
  if (divisor <= 0n) {
    throw new AppError("Divisor must be positive.", 500, "INVALID_DIVISOR");
  }
  if (numerator < 0n) {
    throw new AppError("Numerator must be non-negative.", 500, "INVALID_NUMERATOR");
  }
  const quotient = numerator / divisor;
  const remainder = numerator % divisor;
  const twiceRemainder = remainder * 2n;

  if (twiceRemainder > divisor) {
    return Number(quotient + 1n);
  }
  if (twiceRemainder < divisor) {
    return Number(quotient);
  }
  // Exact half: round to even
  return Number(quotient % 2n === 0n ? quotient : quotient + 1n);
}

export interface CommissionSplitResult {
  grossAmountPaise: number;
  commissionBasePaise: number;
  commissionRateBps: number;
  commissionAmountPaise: number;
  platformFeePaise: number;
  taxAmountPaise: number;
  netProviderEarningsPaise: number;
  roundingPolicy: typeof ROUNDING_POLICY;
}

/**
 * Deterministic commission & provider payable calculation in integer paise.
 * Strictly conserves:
 *   grossAmountPaise === commissionAmountPaise + netProviderEarningsPaise + platformFeePaise + taxAmountPaise
 */
export function calculateCommissionSplit(input: {
  capturedAmountPaise: number;
  platformFeePaise?: number;
  taxAmountPaise?: number;
  commissionRateBps: number;
}): CommissionSplitResult {
  const gross = input.capturedAmountPaise;
  const platformFee = input.platformFeePaise ?? 0;
  const tax = input.taxAmountPaise ?? 0;
  const bps = input.commissionRateBps;

  if (
    !Number.isInteger(gross) ||
    !Number.isInteger(platformFee) ||
    !Number.isInteger(tax) ||
    !Number.isInteger(bps) ||
    gross < 0 ||
    platformFee < 0 ||
    tax < 0 ||
    bps < 0 ||
    bps > 10000
  ) {
    throw new AppError("Invalid integer financial inputs for commission calculation.", 400, "INVALID_COMMISSION_INPUT");
  }

  if (platformFee + tax > gross) {
    throw new AppError(
      "Platform fee plus tax cannot exceed captured gross amount.",
      400,
      "INVALID_FEE_COMPONENTS"
    );
  }

  const commissionBase = gross - platformFee - tax;
  const commissionAmount = divideRoundHalfEven(BigInt(commissionBase) * BigInt(bps), 10000n);
  const netProviderEarnings = commissionBase - commissionAmount;

  if (commissionAmount + netProviderEarnings + platformFee + tax !== gross) {
    throw new AppError("Commission accounting conservation invariant violated.", 500, "LEDGER_INVARIANT_ERROR");
  }

  return {
    grossAmountPaise: gross,
    commissionBasePaise: commissionBase,
    commissionRateBps: bps,
    commissionAmountPaise: commissionAmount,
    platformFeePaise: platformFee,
    taxAmountPaise: tax,
    netProviderEarningsPaise: netProviderEarnings,
    roundingPolicy: ROUNDING_POLICY,
  };
}

export interface RefundReversalSplitResult {
  commissionReversalPaise: number;
  providerDeductionPaise: number;
  platformFeeReversalPaise: number;
  taxReversalPaise: number;
}

/**
 * Deterministically split a refund across remaining refundable components so cumulative
 * reversals never exceed original postings and sum strictly equals refundAmountPaise.
 */
export function calculateRefundReversalSplit(input: {
  refundAmountPaise: number;
  remainingCapturedPaise: number;
  remainingCommissionPaise: number;
  remainingProviderPaise: number;
  remainingPlatformFeePaise: number;
  remainingTaxPaise: number;
}): RefundReversalSplitResult {
  const {
    refundAmountPaise,
    remainingCapturedPaise,
    remainingCommissionPaise,
    remainingProviderPaise,
    remainingPlatformFeePaise,
    remainingTaxPaise,
  } = input;

  if (
    refundAmountPaise <= 0 ||
    refundAmountPaise > remainingCapturedPaise ||
    remainingCommissionPaise + remainingProviderPaise + remainingPlatformFeePaise + remainingTaxPaise !==
      remainingCapturedPaise
  ) {
    throw new AppError(
      "Invalid refund reversal balances for proportional allocation.",
      409,
      "INVALID_REFUND_ALLOCATION"
    );
  }

  if (refundAmountPaise === remainingCapturedPaise) {
    return {
      commissionReversalPaise: remainingCommissionPaise,
      providerDeductionPaise: remainingProviderPaise,
      platformFeeReversalPaise: remainingPlatformFeePaise,
      taxReversalPaise: remainingTaxPaise,
    };
  }

  const denom = BigInt(remainingCapturedPaise);
  const num = BigInt(refundAmountPaise);

  const feeRev = Math.min(
    remainingPlatformFeePaise,
    divideRoundHalfEven(BigInt(remainingPlatformFeePaise) * num, denom)
  );
  const taxRev = Math.min(
    remainingTaxPaise,
    divideRoundHalfEven(BigInt(remainingTaxPaise) * num, denom)
  );
  let commRev = Math.min(
    remainingCommissionPaise,
    divideRoundHalfEven(BigInt(remainingCommissionPaise) * num, denom)
  );
  let provDeduct = refundAmountPaise - feeRev - taxRev - commRev;

  if (provDeduct > remainingProviderPaise) {
    const overflow = provDeduct - remainingProviderPaise;
    provDeduct = remainingProviderPaise;
    commRev = Math.min(remainingCommissionPaise, commRev + overflow);
  } else if (provDeduct < 0) {
    const deficit = -provDeduct;
    provDeduct = 0;
    commRev = Math.max(0, commRev - deficit);
  }

  if (feeRev + taxRev + commRev + provDeduct !== refundAmountPaise) {
    throw new AppError("Refund reversal conservation invariant violated.", 500, "LEDGER_INVARIANT_ERROR");
  }

  return {
    commissionReversalPaise: commRev,
    providerDeductionPaise: provDeduct,
    platformFeeReversalPaise: feeRev,
    taxReversalPaise: taxRev,
  };
}
