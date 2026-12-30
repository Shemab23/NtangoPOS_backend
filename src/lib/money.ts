export function roundUpTo100Rwf(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.ceil(Math.round(amount * 100) / 100 / 100) * 100;
}

export function calculateLineTaxRwf(
  roundedLineTotalRwf: number,
  ratePercent: number,
  mode: "inclusive" | "exclusive",
): number {
  if (ratePercent <= 0 || roundedLineTotalRwf <= 0) return 0;
  if (mode === "inclusive") {
    return Math.round(
      roundedLineTotalRwf - roundedLineTotalRwf / (1 + ratePercent / 100),
    );
  }
  return Math.round((roundedLineTotalRwf * ratePercent) / 100);
}
