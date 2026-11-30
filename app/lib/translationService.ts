/**
 * TravelGrin Unified Translation Service (Backend)
 * Provides robust translation to Portuguese, English, Italian, and Spanish.
 * Uses Google Chrome Dict API, MyMemory Translation API, and AI APIs with proper UTF-8 decoding.
 */

import {
  cleanAndRepairText,
  protectEmojisForTranslation,
  restoreProtectedEmojis,
  isEmojiOrPunctuationOnly,
} from "./encodingUtils";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function fetchWithTimeout(url: string, opts: RequestInit = {}, ms: number = 4000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    clearTimeout(id);
    return res;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

/**
 * Translates a single text chunk using Google Chrome Dict endpoint
 */
async function translateViaGoogleDict(text: string, sl: string, tl: string): Promise<string | null> {
  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "es,en,pt;q=0.9",
        },
      },
      3500
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data) && data[0]) {
      const candidate = String(data[0]).trim();
      if (candidate && !candidate.includes("\uFFFD")) {
        return candidate;
      }
    }
  } catch {}
  return null;
}

/**
 * Translates a single text chunk using MyMemory Translated API
 */
async function translateViaMyMemory(text: string, sl: string, tl: string): Promise<string | null> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(sl)}|${encodeURIComponent(tl)}`;
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json",
        },
      },
      3500
    );
    if (!res.ok) return null;
    const data = await res.json();
    const trans = data?.responseData?.translatedText;
    if (trans && typeof trans === "string" && !trans.includes("MYMEMORY WARNING") && !trans.includes("\uFFFD")) {
      return trans.trim();
    }
  } catch {}
  return null;
}

/**
 * Translates a text string from sourceLang to targetLang with automatic fallbacks.
 * Preserves clean UTF-8 accented characters and language nuances (e.g. Portuguese: ã, õ, ç, etc.)
 */
export async function translateText(text: string, sourceLang: string = "es", targetLang: string = "pt"): Promise<string> {
  const trimmed = String(text ?? "").trim();
  if (!trimmed || sourceLang === targetLang || isEmojiOrPunctuationOnly(trimmed)) return trimmed;

  const { text: safeText, emojis } = protectEmojisForTranslation(trimmed);

  // 1. Google Chrome Dict API
  const gResult = await translateViaGoogleDict(safeText, sourceLang, targetLang);
  if (gResult && gResult !== safeText) {
    return cleanAndRepairText(restoreProtectedEmojis(gResult, emojis));
  }

  // 2. MyMemory Translation API
  const mResult = await translateViaMyMemory(safeText, sourceLang, targetLang);
  if (mResult && mResult !== safeText) {
    return cleanAndRepairText(restoreProtectedEmojis(mResult, emojis));
  }

  return cleanAndRepairText(trimmed);
}

/**
 * Translates a publication paragraph or HTML fragment to a target language
 */
export async function translateFragment(
  fragment: string,
  sourceLang: string = "es",
  targetLang: string = "pt",
  isHtml: boolean = false
): Promise<string> {
  if (!fragment || sourceLang === targetLang) return fragment;

  if (!isHtml) {
    const lines = fragment.split("\n");
    const translatedLines = await Promise.all(
      lines.map(async (line) => {
        const lineTrimmed = line.trim();
        if (!lineTrimmed) return "";
        if (lineTrimmed.length <= 400) {
          return translateText(lineTrimmed, sourceLang, targetLang);
        }
        const sentences = lineTrimmed.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [lineTrimmed];
        const transSentences = await Promise.all(sentences.map((s) => translateText(s.trim(), sourceLang, targetLang)));
        return transSentences.join(" ");
      })
    );
    return cleanAndRepairText(translatedLines.join("\n"));
  }

  // HTML content
  const parts = fragment.split(/(<\/?[a-z0-9]+\b[^>]*>)/gi);
  const translatedParts = await Promise.all(
    parts.map(async (part) => {
      if (!part || /^<\/?[a-z0-9]+/i.test(part)) return part;
      const trimmed = part.trim();
      if (!trimmed || isEmojiOrPunctuationOnly(trimmed)) return part;
      const leadingSpace = part.match(/^\s*/)?.[0] || "";
      const trailingSpace = part.match(/\s*$/)?.[0] || "";
      const trans = await translateText(trimmed, sourceLang, targetLang);
      return `${leadingSpace}${trans}${trailingSpace}`;
    })
  );

  return cleanAndRepairText(translatedParts.join(""));
}

