export type CurrencyCode =
  | "ARS"
  | "USD"
  | "EUR"
  | "BRL"
  | "CLP"
  | "COP"
  | "MXN"
  | "PEN"
  | "UYU"
  | "JPY"
  | "RUB";

export type PriceOverride = {
  currency: CurrencyCode;
  amount: string | number;
};

const DEFAULT_BY_COUNTRY: Record<string, CurrencyCode> = {
  argentina: "ARS",
  rusia: "RUB",
  russia: "RUB",
  espana: "EUR",
  españa: "EUR",
  portugal: "EUR",
  italia: "EUR",
  francia: "EUR",
  alemania: "EUR",
  brasil: "BRL",
  chile: "CLP",
  colombia: "COP",
  mexico: "MXN",
  peru: "PEN",
  uruguay: "UYU",
  japon: "JPY",
  japonia: "JPY",
  japan: "JPY",
};

const USD_RATES: Record<CurrencyCode, number> = {
  USD: 1,
  ARS: 800,
  EUR: 0.92,
  BRL: 5.0,
  CLP: 900,
  COP: 4000,
  MXN: 17,
  PEN: 3.7,
  UYU: 39,
  JPY: 150,
  RUB: 90,
};

export const CURRENCY_SIGNS: Record<CurrencyCode, string> = {
  USD: "$",
  ARS: "$",
  EUR: "€",
  BRL: "R$",
  CLP: "$",
  COP: "$",
  MXN: "$",
  PEN: "S/",
  UYU: "$U",
  JPY: "¥",
  RUB: "₽",
};

export function getCurrencySign(currency: CurrencyCode | string | null | undefined): string {
  const code = String(currency ?? "").trim().toUpperCase() as CurrencyCode;
  return CURRENCY_SIGNS[code] ?? "$";
}

export function formatCurrencyOptionLabel(currency: string): string {
  const code = String(currency ?? "").trim().toUpperCase() as CurrencyCode;
  const sign = CURRENCY_SIGNS[code];
  return sign ? `${code} (${sign})` : code;
}

export function parseAmount(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (!value) return null;
  const cleaned = String(value).replace(/[^\d.,]/g, "").trim();
  if (!cleaned) return null;

  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  let normalized = cleaned;
  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = cleaned.split(",");
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasDot) {
    const parts = cleaned.split(".");
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = cleaned.replace(/\./g, "");
    }
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function normCountry(value: string | null | undefined) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

export function getDefaultCurrencyForCountry(country: string | null | undefined): CurrencyCode {
  const key = normCountry(country);
  if (DEFAULT_BY_COUNTRY[key]) return DEFAULT_BY_COUNTRY[key];
  return "USD";
}

export function convertAmount(
  amount: number,
  from: CurrencyCode,
  to: CurrencyCode
): number {
  const usd = amount / USD_RATES[from];
  return usd * USD_RATES[to];
}

export function formatCurrency(
  amount: number,
  currency: CurrencyCode,
  locale = "es-AR"
) {
  const hasDecimals = Math.abs(amount % 1) > 1e-9;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
  const sign = getCurrencySign(currency);
  return `${currency} ${sign}${formatted}`;
}

export function getDisplayPrice(
  amountRaw: string | null | undefined,
  fromCurrencyRaw: string | null | undefined,
  targetCurrencyRaw: string | null | undefined,
  locale = "es-AR",
  overrides: PriceOverride[] = []
) {
  const amount = parseAmount(amountRaw);
  const from = (fromCurrencyRaw || "").toUpperCase() as CurrencyCode;
  const target = (targetCurrencyRaw || "").toUpperCase() as CurrencyCode;
  const overrideMap = new Map<CurrencyCode, number>();

  overrides.forEach((override) => {
    const code = String(override.currency ?? "").toUpperCase() as CurrencyCode;
    if (!USD_RATES[code]) return;
    const parsed = parseAmount(String(override.amount));
    if (!parsed) return;
    overrideMap.set(code, parsed);
  });

  if (!from || !USD_RATES[from]) return null;

  if (target && USD_RATES[target]) {
    const directOverride = overrideMap.get(target);
    if (directOverride != null) {
      return {
        amount: directOverride,
        currency: target,
        formatted: formatCurrency(directOverride, target, locale),
      };
    }
    if (from === target && amount) {
      return {
        amount,
        currency: from,
        formatted: formatCurrency(amount, from, locale),
      };
    }
  }

  if (!amount) return null;
  return {
    amount,
    currency: from,
    formatted: formatCurrency(amount, from, locale),
  };
}
