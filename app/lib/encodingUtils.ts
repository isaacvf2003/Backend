/**
 * TravelGrin Text Encoding & Mojibake Repair Utilities (Backend)
 * Handles character encoding repairs, UTF-8 normalization, HTML entity decoding,
 * and eliminates corrupted replacement characters (\uFFFD / ) in Spanish, Portuguese,
 * Italian, and English content.
 */

export const EMOJI_SEQUENCE_REGEX = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;

export function protectEmojisForTranslation(text: string): { text: string; emojis: string[] } {
  if (!text) return { text: "", emojis: [] };
  const emojis: string[] = [];
  const protectedText = String(text).replace(EMOJI_SEQUENCE_REGEX, (match) => {
    const idx = emojis.length;
    emojis.push(match);
    return `[[TGEMJ_${idx}]]`;
  });
  return { text: protectedText, emojis };
}

export function restoreProtectedEmojis(text: string, emojis: string[]): string {
  if (!text || !emojis.length) return text;
  return String(text).replace(/\[\s*\[\s*TGEMJ[_\s-]*(\d+)\s*\]\s*\]/gi, (full, idxStr) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && idx >= 0 && idx < emojis.length ? emojis[idx] : full;
  });
}

export function isEmojiOrPunctuationOnly(text: string): boolean {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return true;
  const withoutEmojis = trimmed.replace(EMOJI_SEQUENCE_REGEX, "").replace(/[\uFE0F\u200D\s•>▪·\-–—|:;,.!?¿¡()[\]{}]+/g, "");
  return withoutEmojis.length === 0;
}

export function decodeHtmlEntities(raw: string): string {
  if (!raw) return "";
  return String(raw)
    .replace(/&atilde;/gi, "ã")
    .replace(/&otilde;/gi, "õ")
    .replace(/&ccedil;/gi, "ç")
    .replace(/&eacute;/gi, "é")
    .replace(/&aacute;/gi, "á")
    .replace(/&iacute;/gi, "í")
    .replace(/&oacute;/gi, "ó")
    .replace(/&uacute;/gi, "ú")
    .replace(/&ntilde;/gi, "ñ")
    .replace(/&uuml;/gi, "ü")
    .replace(/&ecirc;/gi, "ê")
    .replace(/&ocirc;/gi, "ô")
    .replace(/&acirc;/gi, "â")
    .replace(/&agrave;/gi, "à")
    .replace(/&egrave;/gi, "è")
    .replace(/&igrave;/gi, "ì")
    .replace(/&ograve;/gi, "ò")
    .replace(/&ugrave;/gi, "ù")
    .replace(/&Atilde;/g, "Ã")
    .replace(/&Otilde;/g, "Õ")
    .replace(/&Ccedil;/g, "Ç")
    .replace(/&Eacute;/g, "É")
    .replace(/&Aacute;/g, "Á")
    .replace(/&Iacute;/g, "Í")
    .replace(/&Oacute;/g, "Ó")
    .replace(/&Uacute;/g, "Ú")
    .replace(/&Ntilde;/g, "Ñ")
    .replace(/&Uuml;/g, "Ü")
    .replace(/&Ecirc;/g, "Ê")
    .replace(/&Ocirc;/g, "Ô")
    .replace(/&Acirc;/g, "Â")
    .replace(/&Agrave;/g, "À")
    .replace(/&Egrave;/g, "È")
    .replace(/&Igrave;/g, "Ì")
    .replace(/&Ograve;/g, "Ò")
    .replace(/&Ugrave;/g, "Ù")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&iexcl;/gi, "¡")
    .replace(/&iquest;/gi, "¿")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(Number(dec));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    });
}

export function cleanAndRepairText(raw: string): string {
  if (!raw) return "";
  if (/^(?:https?:\/\/|mailto:|tel:|data:|\/)/i.test(raw)) return raw;
  let text = String(raw);

  // 1. Comprehensive HTML entity decoding
  text = decodeHtmlEntities(text);

  // 2. Comprehensive Mojibake repairs (Latin-1 / Windows-1252 misinterpretations of UTF-8)
  text = text
    .replace(/Ã¡/g, "á")
    .replace(/Ã©/g, "é")
    .replace(/Ã­/g, "í")
    .replace(/Ã³/g, "ó")
    .replace(/Ãº/g, "ú")
    .replace(/Ã±/g, "ñ")
    .replace(/Ã¼/g, "ü")
    .replace(/Ã£/g, "ã")
    .replace(/Ãµ/g, "õ")
    .replace(/Ã§/g, "ç")
    .replace(/Ãª/g, "ê")
    .replace(/Ã¢/g, "â")
    .replace(/Ã´/g, "ô")
    .replace(/Ã€/g, "À")
    .replace(/Ã /g, "Á")
    .replace(/Ã‰/g, "É")
    .replace(/Ã /g, "Í")
    .replace(/Ã“/g, "Ó")
    .replace(/Ãš/g, "Ú")
    .replace(/Ã‘/g, "Ñ")
    .replace(/Ãƒ/g, "Ã")
    .replace(/Ã•/g, "Õ")
    .replace(/Ã‡/g, "Ç")
    .replace(/ÃŠ/g, "Ê")
    .replace(/Ã‚/g, "Â")
    .replace(/Ã”/g, "Ô")
    .replace(/Â¿/g, "¿")
    .replace(/Â¡/g, "¡")
    .replace(/Â°/g, "°")
    .replace(/Â«/g, "«")
    .replace(/Â»/g, "»")
    .replace(/â† /g, "←")
    .replace(/â†’/g, "→")
    .replace(/â€”/g, "—")
    .replace(/â€“/g, "–")
    .replace(/â€œ/g, "“")
    .replace(/â€ /g, "”")
    .replace(/â€˜/g, "‘")
    .replace(/â€™/g, "’")
    .replace(/â€¢/g, "•")
    .replace(/â€¦/g, "…");

  // 3. Safe double-encoding repair (ONLY if real UTF-8 multi-byte sequences exist and can be decoded with FATAL: true)
  if (/[ÃÂ][\u0080-\u00BF]|â[\u0080-\u009F]/.test(text)) {
    try {
      const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (decoded && decoded !== text && !decoded.includes("\uFFFD")) {
        text = decoded;
      }
    } catch {
      // Keep best effort
    }
  }

  // 4. Contextual Portuguese and Spanish repairs ONLY when real \uFFFD replacement characters exist.
  // Never run ASCII word-boundary guesses on clean UTF-8 text (e.g. "pasás", "padres", "informa", "opera").
  const R = "\uFFFD";
  if (text.includes(R)) {
    text = text
      .replace(new RegExp(`(?:${R}\\s*)+rgos?`, "gi"), (m) => m.toLowerCase().endsWith("s") ? (m[0] === "Ó" || m === m.toUpperCase() ? "ÓRGÃOS" : "órgãos") : (m[0] === "Ó" || m === m.toUpperCase() ? "ÓRGÃO" : "órgão"))
      .replace(new RegExp(`rgo(?:${R})+s?`, "gi"), (m) => m.toLowerCase().endsWith("s") ? "órgãos" : "órgão")
      .replace(new RegExp(`p(?:${R})+blic([oa]s?)`, "gi"), "públic$1")
      .replace(new RegExp(`Justi(?:${R})+a`, "gi"), "Justiça")
      .replace(new RegExp(`prote(?:${R})+o`, "gi"), "proteção")
      .replace(new RegExp(`atrav(?:${R})+s`, "gi"), "através")
      .replace(new RegExp(`assist(?:${R})+ncia`, "gi"), (m) => m[0] === "A" ? "Assistência" : "assistência")
      .replace(new RegExp(`jur(?:${R})+dic([oa]s?)`, "gi"), "jurídic$1")
      .replace(new RegExp(`voc(?:${R})+s?`, "gi"), (m) => m.toLowerCase().endsWith("s") ? (m[0] === "V" ? "Vocês" : "vocês") : (m[0] === "V" ? "Você" : "você"))
      .replace(new RegExp(`c(?:${R})+ve(l|is)`, "gi"), (_, suf) => suf.toLowerCase() === "is" ? "cíveis" : "cível")
      .replace(new RegExp(`jurisdi(?:${R})+o`, "gi"), "jurisdição")
      .replace(new RegExp(`pa(?:${R})+s(es)?`, "gi"), (_, suf) => suf ? "países" : "país")
      .replace(new RegExp(`(?:${R})+mbito`, "gi"), "ámbito")
      .replace(new RegExp(`crit(?:${R})+ri([oa]s?)`, "gi"), "critéri$1")
      .replace(new RegExp(`necess(?:${R})+ri([oa]s?)`, "gi"), "necessári$1")
      .replace(new RegExp(`representa(?:${R})+o`, "gi"), (m) => m[0] === "R" ? "Representação" : "representação")
      .replace(new RegExp(`apresenta(?:${R})+o`, "gi"), "apresentação")
      .replace(new RegExp(`documenta(?:${R})+o`, "gi"), "documentação")
      .replace(new RegExp(`situa(?:${R})+o`, "gi"), "situação")
      .replace(new RegExp(`patroc(?:${R})+nio`, "gi"), "patrocínio")
      .replace(new RegExp(`servi(?:${R})+([oa]s?)`, "gi"), (m) => (m[0] === "S" ? "Serviç" : "serviç") + m.slice(m.length - (m.toLowerCase().endsWith("os") || m.toLowerCase().endsWith("as") ? 2 : 1)))
      .replace(new RegExp(`t(?:${R})+cni(c[oa]s?)`, "gi"), "técni$1")
      .replace(new RegExp(`contradit(?:${R})+ri([oa]s?)`, "gi"), "contraditóri$1")
      .replace(new RegExp(`lota(?:${R})+o`, "gi"), "lotação")
      .replace(new RegExp(`j(?:${R})+ri`, "gi"), "júri")
      .replace(new RegExp(`subs(?:${R})+di([oa]s?)`, "gi"), "subsídi$1")
      .replace(new RegExp(`gest(?:${R})+o`, "gi"), (m) => m[0] === "G" ? "Gestão" : "gestão")
      .replace(new RegExp(`informa(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "informações" : "informação")
      .replace(new RegExp(`aten(?:${R})+o`, "gi"), "atenção")
      .replace(new RegExp(`dire(?:${R})+o`, "gi"), "direção")
      .replace(new RegExp(`educa(?:${R})+o`, "gi"), "educação")
      .replace(new RegExp(`avalia(?:${R})+o`, "gi"), "avaliação")
      .replace(new RegExp(`inscri(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "inscrições" : "inscrição")
      .replace(new RegExp(`habilita(?:${R})+o`, "gi"), "habilitação")
      .replace(new RegExp(`autoriza(?:${R})+o`, "gi"), "autorização")
      .replace(new RegExp(`disposi(?:${R})+o`, "gi"), "disposição")
      .replace(new RegExp(`comunica(?:${R})+o`, "gi"), "comunicação")
      .replace(new RegExp(`condi(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "condições" : "condição")
      .replace(new RegExp(`opera(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "operações" : "operação")
      .replace(new RegExp(`institui(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "instituições" : "instituição")
      .replace(new RegExp(`organiza(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "organizações" : "organização")
      .replace(new RegExp(`obriga(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "obrigações" : "obrigação")
      .replace(new RegExp(`solu(?:${R})+([oa]s?)`, "gi"), (_, suf) => suf.toLowerCase().startsWith("e") ? "soluções" : "solução")
      .replace(new RegExp(`estrat(?:${R})+gi([as]+)`, "gi"), "estratégi$1")
      .replace(new RegExp(`acad(?:${R})+mic([oa]s?)`, "gi"), "acadêmic$1")
      .replace(new RegExp(`trajet(?:${R})+ria`, "gi"), "trajetória")
      .replace(new RegExp(`refer(?:${R})+ncia`, "gi"), "referência")
      .replace(new RegExp(`experi(?:${R})+ncia`, "gi"), "experiência")
      .replace(new RegExp(`perman(?:${R})+ncia`, "gi"), "permanência")
      .replace(new RegExp(`vig(?:${R})+ncia`, "gi"), "vigência")
      .replace(new RegExp(`pre(?:${R})+o`, "gi"), "preço")
      .replace(new RegExp(`padr(?:${R})+es`, "gi"), "padrões")
      .replace(new RegExp(`vis(?:${R})+ve(l|is)`, "gi"), (_, suf) => suf.toLowerCase() === "is" ? "visíveis" : "visível")
      .replace(new RegExp(`hor(?:${R})+ri([oa]s?)`, "gi"), "horári$1")
      .replace(new RegExp(`n(?:${R})+ve(l|is)`, "gi"), (_, suf) => suf.toLowerCase() === "is" ? "níveis" : "nível")
      .replace(new RegExp(`respons(?:${R})+ve(l|is)`, "gi"), (_, suf) => suf.toLowerCase() === "is" ? "responsáveis" : "responsável")
      .replace(new RegExp(`dispon(?:${R})+ve(l|is)`, "gi"), (_, suf) => suf.toLowerCase() === "is" ? "disponíveis" : "disponível")
      .replace(new RegExp(`acesso\\s+(?:${R}+|à)\\s+Justiça`, "gi"), "acesso à Justiça")
      .replace(new RegExp(`acesso\\s+${R}+\\s+`, "gi"), "acesso à ")
      .replace(new RegExp(`([.\\n]|^)\\s*${R}+\\s+o\\s+recurso\\b`, "gi"), "$1 É o recurso")
      .replace(new RegExp(`([.\\n]|^)\\s*${R}+\\s+necessári([oa])\\b`, "gi"), "$1 É necessária")
      .replace(new RegExp(`\\b(atendimento|serviço|caso|procedimento|recurso)\\s+${R}+\\s+`, "gi"), "$1 é ")
      .replace(new RegExp(`\\b([A-Za-z]+)\\s+${R}+\\s+([a-z]+)`, "g"), "$1 é $2")
      .replace(new RegExp(`${R}+`, "g"), "");
  }

  return text;
}

export async function decodeResponseHtml(res: Response): Promise<string> {
  try {
    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    const cType = res.headers?.get("content-type") || "";
    let charset = (cType.match(/charset=([^;]+)/i)?.[1] || "").trim().toLowerCase().replace(/['"]/g, "");

    if (!charset) {
      const preview = new TextDecoder("ascii", { fatal: false }).decode(bytes.subarray(0, 2048));
      const metaMatch =
        preview.match(/<meta[^>]+charset=['"]?([^'">\s;]+)/i) ||
        preview.match(/<meta[^>]+content=['"][^'"]*charset=([^'">\s;]+)/i);
      if (metaMatch) {
        charset = metaMatch[1].trim().toLowerCase();
      }
    }

    if (/^(iso-8859-1|latin1|windows-1252|cp1252)$/i.test(charset)) {
      try {
        return new TextDecoder("windows-1252").decode(bytes);
      } catch {}
    }

    try {
      const utf8Text = new TextDecoder("utf-8").decode(bytes);
      if (utf8Text.includes("\uFFFD")) {
        try {
          const winText = new TextDecoder("windows-1252").decode(bytes);
          if (!winText.includes("\uFFFD")) {
            return winText;
          }
        } catch {}
      }
      return utf8Text;
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  } catch {
    return res.text();
  }
}

