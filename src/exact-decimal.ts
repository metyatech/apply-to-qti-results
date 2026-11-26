export type ExactDecimal = {
  coefficient: bigint;
  scale: number;
};

const MAX_EXPANSION_DIGITS = 10_000;
const DECIMAL_PATTERN =
  /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;

export function parseExactDecimal(value: string): ExactDecimal | null {
  const match = DECIMAL_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }

  const [
    ,
    sign,
    wholeDigits = "",
    fractionAfterWhole,
    fractionOnly,
    rawExponent,
  ] = match;
  const fractionalDigits = fractionAfterWhole ?? fractionOnly ?? "";
  const digits = `${wholeDigits}${fractionalDigits}`.replace(/^0+/, "");
  if (digits.length === 0) {
    return { coefficient: 0n, scale: 0 };
  }

  const exponentDigits = rawExponent?.replace(/^[+-]?0*/, "") ?? "0";
  if (exponentDigits.length > 5) {
    throw new RangeError("decimal exponent exceeds supported exact range");
  }
  const exponent =
    exponentDigits.length === 0
      ? 0n
      : BigInt(`${rawExponent?.startsWith("-") ? "-" : ""}${exponentDigits}`);
  if (
    exponent > BigInt(MAX_EXPANSION_DIGITS) ||
    exponent < -BigInt(MAX_EXPANSION_DIGITS)
  ) {
    throw new RangeError("decimal exponent exceeds supported exact range");
  }

  let coefficient = BigInt(digits);
  if (sign === "-") {
    coefficient = -coefficient;
  }
  let scale = fractionalDigits.length - Number(exponent);

  if (scale < 0) {
    if (-scale > MAX_EXPANSION_DIGITS) {
      throw new RangeError("decimal expansion exceeds supported exact range");
    }
    coefficient *= 10n ** BigInt(-scale);
    scale = 0;
  }
  if (scale > MAX_EXPANSION_DIGITS) {
    throw new RangeError("decimal expansion exceeds supported exact range");
  }

  while (scale > 0 && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }
  return { coefficient, scale };
}

export function parseScoreCapValue(value: string): number {
  const decimal = parseExactDecimal(value);
  if (!decimal || decimal.scale !== 0 || decimal.coefficient <= 0n) {
    throw new TypeError("SCORE_CAP value must be a positive safe integer");
  }
  if (decimal.coefficient > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new TypeError("SCORE_CAP value must be a positive safe integer");
  }
  return Number(decimal.coefficient);
}

export function validateScoreCap(
  scoreCap: unknown,
): asserts scoreCap is number {
  if (
    typeof scoreCap !== "number" ||
    !Number.isSafeInteger(scoreCap) ||
    scoreCap <= 0
  ) {
    throw new TypeError("scoreCap must be a positive safe integer");
  }
}

export function sumAndCapScores(
  scores: readonly ExactDecimal[],
  cap: number,
): string {
  let scale = 0;
  for (const score of scores) {
    scale = Math.max(scale, score.scale);
  }
  if (scale > MAX_EXPANSION_DIGITS) {
    throw new RangeError("decimal expansion exceeds supported exact range");
  }

  let total = 0n;
  for (const score of scores) {
    total += score.coefficient * 10n ** BigInt(scale - score.scale);
  }
  const scaledCap = BigInt(cap) * 10n ** BigInt(scale);
  return formatExactDecimal(total > scaledCap ? scaledCap : total, scale);
}

export function exactDecimalIsAboveCap(
  decimal: ExactDecimal,
  cap: number,
): boolean {
  const scaledCap = BigInt(cap) * 10n ** BigInt(decimal.scale);
  return decimal.coefficient > scaledCap;
}

function formatExactDecimal(coefficient: bigint, scale: number): string {
  if (coefficient === 0n) {
    return "0";
  }
  const negative = coefficient < 0n;
  const absolute = negative ? -coefficient : coefficient;
  const digits = absolute.toString();
  const padded = digits.padStart(scale + 1, "0");
  const value =
    scale === 0
      ? padded
      : `${padded.slice(0, -scale)}.${padded.slice(-scale)}`.replace(
          /\.?0+$/,
          "",
        );
  return `${negative ? "-" : ""}${value}`;
}
