/**
 * Travelgrin AI Publication Agents Architecture
 * 
 * Hierarchy of Authority:
 * 1. Admin Custom Prompt (Primary Editorial Authority)
 * 2. Real Scraped Web Facts
 * 3. Technical System Rules (Valid JSON schema, safety)
 * 4. Internal Travelgrin Rules (Only when they DO NOT contradict the Admin prompt)
 * 
 * Rules:
 * - Pure technical SYSTEM prompts.
 * - Admin prompts are never altered, hidden or diluted.
 * - Provider chain: Gemini -> OpenAI -> Controlled Error (Zero invented filler content).
 * - Full debug logs tracing input -> prompt -> raw output -> normalized validation.
 */

export type I18nRecord = Record<string, string>;

function escapeRegExp(str: string): string {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkPromptOmitEntityName(prompt?: string): boolean {
  if (!prompt) return false;
  return /\b(?:que\s+no\s+(?:contenga|tenga|incluya|mencione|diga)|sin\s+(?:el\s+)?nombre|no\s+(?:incluir|poner|mencionar|usar|coloques?|pongas?)\s+(?:el\s+)?nombre|omitir\s+(?:el\s+)?nombre|omitiendo\s+(?:el\s+)?nombre|sin\s+(?:mencionar|nombrar)\s+(?:la\s+)?(?:instituci[oó]n|empresa|marca|entidad|oferente|universidad|hospital|colegio))\b/i.test(prompt);
}

export function cleanTitleOmitEntity(
  title: string,
  baseEntityName: string,
  publisherName?: string
): string {
  if (!title) return "";
  let res = title;

  const rawNames = [publisherName, baseEntityName]
    .filter(Boolean)
    .map((n) => n!.trim())
    .filter((n) => n.length >= 3);

  const namesToStrip: string[] = [];
  for (const n of rawNames) {
    if (!namesToStrip.includes(n)) namesToStrip.push(n);
    const withoutPrefix = n.replace(/^(?:universidad|instituto(?:\s+universitario)?|hospital|sanatorio|cl[ií]nica|colegio|fundaci[oó]n|asociaci[oó]n|empresa)\s+/i, "").trim();
    if (withoutPrefix && withoutPrefix.length >= 4 && !namesToStrip.includes(withoutPrefix)) {
      namesToStrip.push(withoutPrefix);
    }
  }

  namesToStrip.sort((a, b) => b.length - a.length);

  for (const name of namesToStrip) {
    const esc = escapeRegExp(name);

    // 1. Remove at beginning followed by delimiter: e.g. "Universidad Siglo 21 | ", "Universidad Siglo 21: "
    res = res.replace(new RegExp(`^${esc}\\s*[:|–—\\-•]\\s*`, "i"), "");

    // 2. Remove at ending preceded by delimiter: e.g. " | Universidad Siglo 21", " - Universidad Siglo 21"
    res = res.replace(new RegExp(`\\s*[:|–—\\-•]\\s*${esc}$`, "i"), "");

    // 3. Remove prepositional phrases: e.g. " en Universidad Siglo 21", " de Universidad Siglo 21"
    res = res.replace(new RegExp(`\\s+(?:en|de|del|para|por|con)\\s+${esc}\\b`, "gi"), "");

    // 4. Remove standalone occurrences
    res = res.replace(new RegExp(`\\b${esc}\\b`, "gi"), "");
  }

  res = res
    .replace(/^[\s:|–—\-•,;.]+/g, "")
    .replace(/[\s:|–—\-•,;.]+$/g, "")
    .replace(/\s*[:|–—\-•]\s*[:|–—\-•]\s*/g, " | ")
    .replace(/\s{2,}/g, " ")
    .trim();

  return res;
}

export function extractRequestedCount(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase();
  const wordMap: Record<string, number> = {
    un: 1, una: 1, uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
  };
  const wordMatch = p.match(/\b(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s*(?:preguntas?|faq|[ií]tems?|puntos?|secci[oó]n(?:es)?|apartados?|consultas?|p[aá]r?r?af?o?s?)\b/i);
  if (wordMatch && wordMatch[1] && wordMap[wordMatch[1]]) {
    return wordMap[wordMatch[1]];
  }
  const digitMatch = p.match(/\b(\d+)\s*(?:preguntas?|faq|[ií]tems?|puntos?|secci[oó]n(?:es)?|apartados?|consultas?|p[aá]r?r?af?o?s?)\b/i);
  if (digitMatch && digitMatch[1]) {
    return parseInt(digitMatch[1], 10);
  }
  const broadMatch = p.trim().match(/^(1\d|[1-9])$/);
  if (broadMatch && broadMatch[1]) {
    return parseInt(broadMatch[1], 10);
  }
  return null;
}

export function detectPromptColors(prompt: string): { titleColor?: string; bodyColor?: string; bodyBold?: boolean } {
  const p = (prompt || "").toLowerCase();
  let titleColor: string | undefined;
  let bodyColor: string | undefined;
  let bodyBold = false;

  const colorMap: Record<string, string> = {
    azul: "#0066cc",
    azules: "#0066cc",
    celeste: "#0284c7",
    celestes: "#0284c7",
    rojo: "#dc2626",
    rojos: "#dc2626",
    roja: "#dc2626",
    rojas: "#dc2626",
    verde: "#16a34a",
    verdes: "#16a34a",
    violeta: "#9333ea",
    violetas: "#9333ea",
    morado: "#9333ea",
    morados: "#9333ea",
    púrpura: "#9333ea",
    purpura: "#9333ea",
    naranja: "#ea580c",
    "naranja claro": "#fb923c",
    naranjas: "#ea580c",
    amarillo: "#ca8a04",
    amarillos: "#ca8a04",
    amarilla: "#ca8a04",
    amarillas: "#ca8a04",
    dorado: "#d97706",
    dorados: "#d97706",
    dorada: "#d97706",
    doradas: "#d97706",
    negro: "#000000",
    negros: "#000000",
    negra: "#000000",
    negras: "#000000",
    negrita: "#000000",
    negritas: "#000000",
    gruesa: "#000000",
    gruesas: "#000000",
    grueso: "#000000",
    gruesos: "#000000",
    bold: "#000000",
    gris: "#4b5563",
    grises: "#4b5563",
    blanco: "#ffffff",
    blancos: "#ffffff",
  };

  const COLOR_NAMES_PATTERN = "rojo|rojos|roja|rojas|azul|azules|celeste|celestes|verde|verdes|violeta|violetas|morado|morados|p[uú]rpura|purpura|naranja(?:\\s+claro)?|naranjas|amarillo|amarillos|amarilla|amarillas|dorado|dorados|dorada|doradas|negro(?:\\s+grueso)?|negros(?:\\s+gruesos)?|negra(?:\\s+gruesa)?|negras(?:\\s+gruesas)?|negritas?|grues[oa]s?|bold|gris|grises|blanco|blancos";

  // Specific question/title target match (including "los títulos de esos párrafos deben ser en..." o "de color negras bold las preguntas"):
  const titleColorMatch =
    p.match(new RegExp(`(?:preguntas?|t[ií]tulos?|subt[ií]tulos?|encabezados?)(?:\\s+(?:de\\s+(?:esos?|cada|los|ambos)\\s+p[aá]r?r?af?o?s?|del\\s+p[aá]rrafo|principales?))?(?:\\s+(?:deben\\s+(?:ser|estar|ir)|tienen\\s+que\\s+(?:ser|estar|ir)|van|sean|en|de|con|color|letras?|texto|bold|negritas?|grues[oa]s?))*\\s+(${COLOR_NAMES_PATTERN})`, "i")) ||
    p.match(new RegExp(`(?:de\\s+)?(?:color\\s+|letras?\\s+)?(${COLOR_NAMES_PATTERN})(?:\\s+bold|\\s+negritas?|\\s+grues[oa]s?)?\\s+(?:para|en)?\\s*(?:las?\\s+preguntas?|el\\s+t[ií]tulo|los\\s+t[ií]tulos?|subt[ií]tulos?)`, "i")) ||
    p.match(new RegExp(`(?:en|de|con)\\s+(?:color\\s+|letras?\\s+)?(${COLOR_NAMES_PATTERN})(?:\\s+grues[oa]s?|\\s+negritas?|\\s+bold)?\\s+(?:para\\s+)?(?:el\\s+t[ií]tulo|los\\s+t[ií]tulos?|las?\\s+preguntas?|subt[ií]tulos?)`, "i"));

  if (titleColorMatch && titleColorMatch[1]) {
    const rawMatched = titleColorMatch[1].trim().toLowerCase();
    titleColor = colorMap[rawMatched] || colorMap[rawMatched.split(/\s+/)[0]];
  }

  // Specific answer/body target match (including "sus respuestas de color naranja claro" or "respuestas en letra negra gruesa"):
  const bodyColorMatch =
    p.match(new RegExp(`(?:respuestas?|su\\s+respuesta|sus\\s+respuestas|explicaci[oó]n)\\s+(?:deben\\s+(?:ser|estar|ir)|tienen\\s+que\\s+(?:ser|estar|ir)|van|sean|en|de|con)?\\s*(?:color|letras?|texto)?\\s*(${COLOR_NAMES_PATTERN})`, "i")) ||
    p.match(new RegExp(`(?:letras?|texto)?\\s*(${COLOR_NAMES_PATTERN})\\s+(?:para|en)\\s+(?:las?\\s+respuestas?|sus?\\s+respuestas?|la\\s+explicaci[oó]n)`, "i")) ||
    p.match(new RegExp(`(?:en|de|con)\\s+(?:color\\s+|letras?\\s+)?(${COLOR_NAMES_PATTERN})\\s+(?:para\\s+)?(?:la\\s+respuesta|las?\\s+respuestas?|sus?\\s+respuestas?|la\\s+explicaci[oó]n)`, "i"));

  if (bodyColorMatch && bodyColorMatch[1]) {
    const rawMatched = bodyColorMatch[1].trim().toLowerCase();
    bodyColor = colorMap[rawMatched] || colorMap[rawMatched.split(/\s+/)[0]];
    if (/(?:respuestas?|explicaci[oó]n)[\s\S]{0,35}(?:grues[oa]s?|negritas?|bold)|(?:grues[oa]s?|negritas?|bold)[\s\S]{0,25}(?:respuestas?|explicaci[oó]n)/i.test(p)) {
      bodyBold = true;
    }
  }

  const isSelectiveBoldRequest = /\b(?:algunas?\s+partes?|ciertas?\s+partes?|partes?\s+importantes?|palabras?\s+claves?|frases?\s+claves?|donde\s+(?:yo\s+)?quier[oa]|resaltad[oa]s?)\b/i.test(p);

  // Fallback broad matching if not targeted:
  if (!titleColor && !isSelectiveBoldRequest) {
    if (/\bceleste[s]?\b|color\s+celeste|en\s+celeste/i.test(p)) titleColor = "#0284c7";
    else if (/\b(?:de\s+)?azul(?:es)?\b|color\s+azul|en\s+azul/i.test(p)) titleColor = "#0066cc";
    else if (/\brojo[as]?\b|color\s+rojo|en\s+rojo/i.test(p)) titleColor = "#dc2626";
    else if (/\bamarill[oas]?\b|color\s+amarillo|en\s+amarillo|dorad[oas]?/i.test(p)) titleColor = "#ca8a04";
    else if (/\bverde[s]?\b|color\s+verde|en\s+verde/i.test(p)) titleColor = "#16a34a";
    else if (/\bvioleta[s]?\b|morado|p[uú]rpura/i.test(p)) titleColor = "#9333ea";
    else if (/\bnaranja\b/i.test(p)) titleColor = "#ea580c";
  }

  if (!bodyColor && !isSelectiveBoldRequest) {
    if (/(?:respuestas?|explicaci[oó]n)\s+(?:en\s+|de\s+)?(?:color\s+|letras?\s+)?negr[oas]+/i.test(p)) bodyColor = "#000000";
    else if (/(?:respuestas?|explicaci[oó]n)\s+(?:en\s+|de\s+)?azul/i.test(p)) bodyColor = "#0066cc";
    else if (/(?:respuestas?|explicaci[oó]n)\s+(?:en\s+|de\s+)?rojo/i.test(p)) bodyColor = "#dc2626";
    else if (/(?:respuestas?|explicaci[oó]n)\s+(?:en\s+|de\s+)?amarill[oas]/i.test(p)) bodyColor = "#ca8a04";
  }

  return { titleColor, bodyColor, bodyBold };
}

export function sanitizeAiHtml(html: string): string {
  if (!html) return "";
  let res = String(html).trim();
  res = res.replace(/^```(?:html)?\s*/i, "").replace(/\s*```$/i, "").trim();

  // Safely unescape double-escaped formatting tags ONLY (never unescape script/iframe/svg/img)
  res = res
    .replace(/&lt;(\/?(?:p|strong|b|em|i|u|ul|ol|li|br)(?:\s*\/)?)&gt;/gi, "<$1>")
    .replace(/&lt;(strong|b|span|p)\s+style=(?:&quot;|")([^"&<>]+)(?:&quot;|")&gt;/gi, (_m, tag, styleVal) => {
      const safeStyle = String(styleVal)
        .split(";")
        .map((part) => part.trim())
        .filter((part) => /^(?:color|font-weight|font-style|text-decoration)\s*:\s*[#a-z0-9\s(),.%-]+$/i.test(part))
        .join("; ");
      return safeStyle ? `<${tag} style="${safeStyle};">` : `<${tag}>`;
    })
    .replace(/&lt;\/(span|strong|b|p)&gt;/gi, "</$1>");

  // Strip dangerous XSS tags/attributes unconditionally
  res = res
    .replace(/<(script|iframe|object|embed|style|svg)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(?:script|iframe|object|embed|style|svg)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "");

  // Fix malformed nested <p> tags or <p> accidentally placed inside <strong>/<span>
  res = res
    .replace(/<(strong|b|span)([^>]*)>\s*<p[^>]*>/gi, "<p><$1$2>")
    .replace(/<\/p>\s*<\/(strong|b|span)>/gi, "</$1></p>")
    .replace(/<p[^>]*>\s*<p[^>]*>/gi, "<p>")
    .replace(/<\/p>\s*<\/p>/gi, "</p>")
    .replace(/<p[^>]*>\s*<\/p>/gi, "");

  return res.trim();
}

export function isEchoingAdminPrompt(outputText: string, adminPrompt?: string): boolean {
  const rawPrompt = String(adminPrompt || "").trim();
  if (!rawPrompt || rawPrompt.length < 18) return false;
  const normalizeForEcho = (value: string) =>
    String(value || "")
      .replace(/<[^>]+>/g, " ")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const outNorm = normalizeForEcho(outputText);
  const promptNorm = normalizeForEcho(rawPrompt);
  if (!outNorm || !promptNorm) return false;
  if (outNorm === promptNorm) return true;
  if (promptNorm.length >= 24 && outNorm.includes(promptNorm.slice(0, Math.min(promptNorm.length, 60)))) return true;
  if (outNorm.length >= 24 && promptNorm.includes(outNorm)) return true;
  const outWords = outNorm.split(" ").filter((w) => w.length >= 3);
  const promptWordsSet = new Set(promptNorm.split(" ").filter((w) => w.length >= 3));
  if (outWords.length >= 4 && promptWordsSet.size >= 4) {
    const overlap = outWords.filter((w) => promptWordsSet.has(w)).length;
    if (overlap / outWords.length >= 0.72) return true;
  }
  return false;
}

export function applyPromptColorStyles(html: string, prompt?: string): string {
  if (!html) return html;

  // Sanitize broken/escaped HTML first and convert markdown **bold** or __bold__
  let res = sanitizeAiHtml(html)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong style="color: #000000; font-weight: 700;">$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong style="color: #000000; font-weight: 700;">$1</strong>');

  // Ensure every <strong> or <b> without an explicit color defaults to #000000 and font-weight: 700
  res = res.replace(/<(strong|b)(?:\s+style="([^"]*)")?>([\s\S]*?)<\/\1>/gi, (_m, tag, existingStyle, content) => {
    const styleStr = String(existingStyle || "").trim();
    const hasColor = /\bcolor\s*:/i.test(styleStr);
    const hasWeight = /\bfont-weight\s*:/i.test(styleStr);
    const parts = [styleStr.replace(/;+\s*$/, "")].filter(Boolean);
    if (!hasColor) parts.push("color: #000000");
    if (!hasWeight) parts.push("font-weight: 700");
    return `<${tag} style="${parts.join("; ")};">${content}</${tag}>`;
  });

  if (!prompt) return sanitizeAiHtml(res);
  const { titleColor, bodyColor, bodyBold } = detectPromptColors(prompt);
  if (!titleColor && !bodyColor && !bodyBold) return sanitizeAiHtml(res);

  // 1. Title/Question/Heading Color Styling
  if (titleColor) {
    if (/<(strong|b)[\s>]/i.test(res)) {
      res = res.replace(/<(strong|b)(?:\s+style="([^"]*)")?>([\s\S]*?)<\/\1>/gi, (_match, tag, existingStyle, content) => {
        const cleanStyle = (existingStyle || "")
          .replace(/color\s*:\s*[^;]+;?/gi, "")
          .replace(/font-weight\s*:\s*[^;]+;?/gi, "")
          .trim()
          .replace(/;+\s*$/, "");
        const newStyle = cleanStyle
          ? `color: ${titleColor}; font-weight: 700; ${cleanStyle};`
          : `color: ${titleColor}; font-weight: 700;`;
        return `<${tag} style="${newStyle}">${content}</${tag}>`;
      });
    } else {
      res = res.replace(/(<p[^>]*>)?(\u00bf[^?<>]+\?|(?:\d+\.|\*|-)?\s*[A-Z\u00c1\u00c9\u00cd\u00d3\u00da\u00d1][^?<>\n\r]+?\?)/gi, (_match, pTag, question) => {
        return `${pTag || ""}<strong style="color: ${titleColor}; font-weight: 700;">${question}</strong>`;
      });
    }
  }

  // 2. Body/Answer/Explanation Color Styling (strictly scoped inside a single <p>...</p>)
  if (bodyColor || bodyBold) {
    const bodyStyleStr = `${bodyColor ? `color: ${bodyColor};` : ""}${bodyBold ? " font-weight: 700;" : ""}`.trim();
    if (/<br\s*\/?>/i.test(res)) {
      res = res.replace(/(<p[^>]*>(?:(?!<\/p>)[\s\S])*?<br\s*\/?>)((?:(?!<\/p>)[\s\S])*?)(<\/p>)/gi, (_match, before, answer, after) => {
        const cleanAnswer = answer.replace(/<span\s+style="color\s*:\s*[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "$1").trim();
        return `${before}<span style="${bodyStyleStr}">${cleanAnswer}</span>${after}`;
      });
    } else if (/<(?:strong|b)[\s>]/i.test(res)) {
      res = res.replace(/(<p[^>]*>(?:(?!<\/p>)[\s\S])*?<\/(?:strong|b)>)((?:(?!<\/p>)[\s\S])*?)(<\/p>)/gi, (match, before, answer, after) => {
        if (!answer.trim()) return match;
        const cleanAnswer = answer.replace(/<span\s+style="color\s*:\s*[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "$1").trim();
        return `${before} <span style="${bodyStyleStr}">${cleanAnswer}</span>${after}`;
      });
    } else {
      res = res.replace(/(<p[^>]*>)((?:(?!<\/p>)[\s\S])*?)(<\/p>)/gi, (match, before, content, after) => {
        if (/<(?:strong|b)[^>]*>.*<\/(?:strong|b)>/i.test(content)) {
          return match;
        }
        return `${before}<span style="${bodyStyleStr}">${content}</span>${after}`;
      });
    }
  }

  return sanitizeAiHtml(res);
}

export function extractFaqQuestionCount(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase();
  const wordMap: Record<string, number> = {
    un: 1, una: 1, uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
  };
  const wordMatch = p.match(/\b(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s*(?:preguntas?(?:\s+frecuentes?)?|faq|consultas?)\b/i);
  if (wordMatch && wordMatch[1] && wordMap[wordMatch[1]]) {
    return wordMap[wordMatch[1]];
  }
  const digitMatch = p.match(/\b(\d+)\s*(?:preguntas?(?:\s+frecuentes?)?|faq|consultas?)\b/i);
  if (digitMatch && digitMatch[1]) {
    return parseInt(digitMatch[1], 10);
  }
  const broadMatch = p.trim().match(/^(1\d|[1-9])$/);
  if (broadMatch && broadMatch[1]) {
    return parseInt(broadMatch[1], 10);
  }
  return null;
}

export function enforceFaqCountAndFilter(html: string, prompt?: string): string {
  if (!html || !prompt || !/\bfaq\b|preguntas?\s+(?:frecuentes?|y\s+respuestas?|con\s+respuestas?)/i.test(prompt)) return html;
  const requestedCount = extractFaqQuestionCount(prompt);
  if (!requestedCount || requestedCount <= 0) return html;

  const UI_TRASH_REGEX =
    /¿QUÉ ESTÁS BUSCANDO|¿En qué momento|¿Cuál va a ser tu próximo paso|¿Dónde querés estudiar|¿Buscás algo más|¿Tenés dudas\?|cookies|iniciar sesión|tipo de formación|de \d+ a \d+ años|elegir|registrate/i;

  const pBlocks = html.match(/<p[\s\S]*?<\/p>/gi) || [];
  if (pBlocks.length === 0) return html;

  const validBlocks: string[] = [];
  const seenQuestions = new Set<string>();

  for (const block of pBlocks) {
    if (UI_TRASH_REGEX.test(block)) continue;
    const qMatch = block.match(/¿[^?]+\?/);
    const qKey = qMatch ? qMatch[0].toLowerCase().replace(/[^a-záéíóúñ]/g, "") : "";
    if (qKey && seenQuestions.has(qKey)) continue;
    if (qKey) seenQuestions.add(qKey);
    validBlocks.push(block);
  }

  if (validBlocks.length > 0) {
    return validBlocks.slice(0, requestedCount).join("\n");
  }

  // Fallback: If all blocks matched UI_TRASH_REGEX, clean out the trash sentences and slice to requested count
  const sanitizedBlocks = pBlocks
    .map((b) => b.replace(UI_TRASH_REGEX, "").trim())
    .filter((b) => b.length > 15);

  if (sanitizedBlocks.length > 0) {
    return sanitizedBlocks.slice(0, requestedCount).join("\n");
  }

  return pBlocks.slice(0, requestedCount).join("\n");
}

export function extractParagraphCount(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const wordMap: Record<string, number> = {
    un: 1, una: 1, uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
  };
  // Matches "dos parafos", "en dos parafos", "2 parafos", "dos parrafos", "2 párrafos", "parrafor", etc.
  const wordMatch = p.match(/\b(?:en\s+|con\s+|de\s+)?(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s*(?:de\s+)?p[aá]r?r?af?o?s?\b/i);
  if (wordMatch && wordMatch[1] && wordMap[wordMatch[1]]) {
    return wordMap[wordMatch[1]];
  }
  const digitMatch = p.match(/\b(?:en\s+|con\s+|de\s+)?(\d+)\s*(?:de\s+)?p[aá]r?r?af?o?s?\b/i);
  if (digitMatch && digitMatch[1]) {
    return parseInt(digitMatch[1], 10);
  }
  return null;
}

export function enforceDescriptionParagraphCount(descHtml: string, prompt?: string): string {
  if (!descHtml) return "";
  const count = extractParagraphCount(prompt);
  if (!count || count <= 0) {
    return enforceParagraphWordLimit(descHtml, prompt);
  }

  // Normalize any <h1>..<h6> headings followed by <p> into <p><strong>Heading</strong><br/>Body</p>
  let resHtml = descHtml.replace(
    /<h[1-6]([^>]*)>([\s\S]*?)<\/h[1-6]>\s*<p([^>]*)>([\s\S]*?)<\/p>/gi,
    (_m, hAttrs, hInner, pAttrs, pInner) => {
      const cleanH = hInner.trim();
      const hasStrong = /^<(?:strong|b)[\s>]/i.test(cleanH);
      const styleMatch = (hAttrs || "").match(/style="([^"]*)"/i);
      const styleAttr = styleMatch ? ` style="${styleMatch[1]}"` : "";
      const wrappedHeading = hasStrong ? cleanH : `<strong${styleAttr}>${cleanH}</strong>`;
      return `<p${pAttrs}>${wrappedHeading}<br/>${pInner.trim()}</p>`;
    }
  );

  // Merge standalone subtitle <p> tags (e.g. <p><strong>Título 1</strong></p><p>Cuerpo 1...</p>) into a single <p>
  const rawParagraphs: string[] = Array.from(resHtml.match(/<p[\s\S]*?<\/p>/gi) || []);
  if (rawParagraphs.length > 1) {
    const mergedParagraphs: string[] = [];
    for (let i = 0; i < rawParagraphs.length; i++) {
      const curr = rawParagraphs[i];
      const next = rawParagraphs[i + 1];
      if (next) {
        const currInner = curr.replace(/^<p[^>]*>|<\/p>$/gi, "").trim();
        const currPlain = currInner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const currWords = currPlain.split(/\s+/).filter(Boolean);
        const nextPlain = next.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const nextWords = nextPlain.split(/\s+/).filter(Boolean);

        const isStandaloneHeadingP =
          currWords.length >= 1 &&
          currWords.length <= 14 &&
          nextWords.length > 14 &&
          !/<br\s*\/?>/i.test(currInner) &&
          (/^<(?:strong|b|span)[^>]*>[\s\S]*<\/(?:strong|b|span)>$/i.test(currInner) || !/[.!?]$/.test(currPlain));

        if (isStandaloneHeadingP) {
          const nextOpenTag = (next.match(/^<p[^>]*>/i) || ["<p>"])[0];
          const nextInner = next.replace(/^<p[^>]*>|<\/p>$/gi, "").trim();
          const formattedTitle = /^<(?:strong|b)[\s>]/i.test(currInner) ? currInner : `<strong>${currInner}</strong>`;
          mergedParagraphs.push(`${nextOpenTag}${formattedTitle}<br/>${nextInner}</p>`);
          i++;
          continue;
        }
      }
      mergedParagraphs.push(curr);
    }
    resHtml = mergedParagraphs.join("\n");
  }

  if (count && count > 0) {
    let paragraphs: string[] = Array.from(resHtml.match(/<p[\s\S]*?<\/p>/gi) || []);
    if (paragraphs.length === 0) {
      paragraphs = descHtml
        .split(/\n\s*\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${p}</p>`);
    }

    if (paragraphs.length > count) {
      resHtml = paragraphs.slice(0, count).join("\n");
    } else if (paragraphs.length < count) {
      const result = [...paragraphs];
      while (result.length < count) {
        let longestIdx = 0;
        let maxLen = 0;
        result.forEach((p, idx) => {
          const len = p.replace(/<[^>]+>/g, "").length;
          if (len > maxLen) {
            maxLen = len;
            longestIdx = idx;
          }
        });

        if (maxLen < 60) break;

        const targetP = result[longestIdx];
        const innerContent = targetP.replace(/^<p[^>]*>|<\/p>$/gi, "").trim();
        const sentences = innerContent.split(/(?<=[.?!])\s+/);
        if (sentences.length >= 2) {
          const mid = Math.ceil(sentences.length / 2);
          const firstPart = sentences.slice(0, mid).join(" ");
          const secondPart = sentences.slice(mid).join(" ");
          result.splice(longestIdx, 1, `<p>${firstPart}</p>`, `<p>${secondPart}</p>`);
        } else {
          break;
        }
      }
      resHtml = result.slice(0, count).join("\n");
    } else {
      resHtml = paragraphs.join("\n");
    }
  }

  // Always enforce word limit across paragraphs
  return enforceParagraphWordLimit(resHtml, prompt);
}

export function extractParagraphWordLimit(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const spanishWordNumberMap: Record<string, number> = {
    cinco: 5, diez: 10, quince: 15, veinte: 20, veinticinco: 25,
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
    setenta: 70, ochenta: 80, noventa: 90, cien: 100,
  };

  // 1. Explicit paragraph context pattern: "(con un / un)? (maximo / limite / hasta / tope / menos de / no mas de) X palabras (en / por / cada) parrafo"
  const pContextMatch =
    p.match(/\b(?:(?:con\s+)?(?:un\s+)?|de\s+)?(?:maximo(?:\s+de)?|limite(?:\s+de)?|hasta|tope(?:\s+de)?|menos(?:\s+de)?|no\s+mas\s+de)\s*(\d{1,3})\s*palabras?\s*(?:en\s+|por\s+)?(?:cada\s+)?p[aá]rrafo/i) ||
    p.match(/p[aá]r?r?af?o?s?\s*(?:con\s+|de\s+)?(?:(?:un\s+)?(?:maximo(?:\s+de)?|limite(?:\s+de)?|hasta|tope(?:\s+de)?|menos(?:\s+de)?|no\s+mas\s+de))?\s*(\d{1,3})\s*palabras/i) ||
    p.match(/\b(\d{1,3})\s*palabras?\s*(?:como\s+|de\s+)?(?:maximo|limite|tope)?\s*(?:en\s+|por\s+)?(?:cada\s+)?p[aá]rrafo/i);

  if (pContextMatch && pContextMatch[1]) {
    const num = parseInt(pContextMatch[1], 10);
    if (num >= 5 && num <= 400) return num;
  }

  // 2. Word number with paragraph context: e.g. "cincuenta palabras en cada parrafo"
  const wordKeys = Object.keys(spanishWordNumberMap).join("|");
  const wordRegex = new RegExp(`\\b(?:(?:con\\s+)?(?:un\\s+)?|de\\s+)?(?:maximo(?:\\s+de)?|limite(?:\\s+de)?|hasta|tope(?:\\s+de)?|menos(?:\\s+de)?|de)?\\s*(${wordKeys})\\s*palabras?\\s*(?:en\\s+|por\\s+)?(?:cada\\s+)?p[aá]rrafo`, "i");
  const wordMatch = p.match(wordRegex);
  if (wordMatch && wordMatch[1]) {
    const num = spanishWordNumberMap[wordMatch[1].toLowerCase()];
    if (num) return num;
  }

  // 3. General word limit in prompt (e.g. "con un maximo de 50 palabras", "un limite de 50 palabras", "maximo 50 palabras"):
  const generalMatch =
    p.match(/\b(?:(?:con\s+)?(?:un\s+)?|de\s+)?(?:maximo(?:\s+de)?|limite(?:\s+de)?|hasta|tope(?:\s+de)?|menos(?:\s+de)?|no\s+mas\s+de)\s*(\d{1,3})\s*palabras?\b/i) ||
    p.match(/\b(\d{1,3})\s*palabras?\s*(?:como\s+|de\s+)?(?:maximo|limite|tope)\b/i);

  if (generalMatch && generalMatch[1]) {
    const num = parseInt(generalMatch[1], 10);
    if (num >= 5 && num <= 400) return num;
  }

  const generalWordRegex = new RegExp(`\\b(?:(?:con\\s+)?(?:un\\s+)?|de\\s+)?(?:maximo(?:\\s+de)?|limite(?:\\s+de)?|hasta|tope(?:\\s+de)?|menos\\s+de|no\\s+mas\\s+de)\\s*(${wordKeys})\\s*palabras?\\b`, "i");
  const generalWordMatch = p.match(generalWordRegex);
  if (generalWordMatch && generalWordMatch[1]) {
    const num = spanishWordNumberMap[generalWordMatch[1].toLowerCase()];
    if (num) return num;
  }

  return null;
}

function trimHtmlWordsPreservingTags(htmlFragment: string, maxWords: number): string {
  const tokens = htmlFragment.match(/<[^>]+>|[^<]+/g) || [];
  let wordsKept = 0;
  const openTags: string[] = [];
  let out = "";

  for (const token of tokens) {
    if (token.startsWith("<")) {
      const closeMatch = token.match(/^<\/\s*([a-z0-9]+)/i);
      const openMatch = token.match(/^<\s*([a-z0-9]+)/i);
      const isSelfClosing = /\/\s*>$/.test(token) || /^<\s*br\b/i.test(token);

      if (closeMatch) {
        const tagName = closeMatch[1].toLowerCase();
        const lastIdx = openTags.lastIndexOf(tagName);
        if (lastIdx !== -1) {
          openTags.splice(lastIdx, 1);
          out += token;
        }
      } else if (wordsKept < maxWords) {
        out += token;
        if (openMatch && !isSelfClosing) {
          openTags.push(openMatch[1].toLowerCase());
        }
      }
      continue;
    }

    if (wordsKept >= maxWords) continue;

    const words = token.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out += token;
      continue;
    }

    const remaining = maxWords - wordsKept;
    if (words.length <= remaining) {
      out += token;
      wordsKept += words.length;
    } else {
      const leadingSpace = /^\s/.test(token) ? " " : "";
      let sliced = words.slice(0, remaining).join(" ");
      sliced = sliced
        .replace(/[\s,:;|\-–—.]+$/, "")
        .replace(/\b(?:y|e|o|u|de|del|en|con|para|por|a|al|sin|sobre|hacia|desde|hasta|un|una|el|la|los|las|sus|su)\s*$/i, "")
        .replace(/[\s,:;|\-–—.]+$/, "")
        .trim();
      out += `${leadingSpace}${sliced}`;
      wordsKept = maxWords;
    }
  }

  while (openTags.length > 0) {
    const tag = openTags.pop();
    out += `</${tag}>`;
  }

  out = out.trim();
  const plainEnd = out.replace(/<[^>]+>/g, "").trim();
  if (plainEnd && !/[.!?]$/.test(plainEnd)) {
    out += ".";
  }
  return out;
}

export function enforceParagraphWordLimit(html: string, prompt?: string): string {
  if (!html) return "";
  const maxWords = extractParagraphWordLimit(prompt);
  if (!maxWords || maxWords <= 0) return html;

  return html.replace(/<p([^>]*)>([\s\S]*?)<\/p>/gi, (match, attrs, inner) => {
    const plainText = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const words = plainText.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return match;

    const trimmedInner = trimHtmlWordsPreservingTags(inner, maxWords);
    return `<p${attrs}>${trimmedInner}</p>`;
  });
}

export function extractTitleWordLimit(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const spanishWordNumberMap: Record<string, number> = {
    un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
    trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
    dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintidos: 22,
    veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
    veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30,
    cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
    noventa: 90, cien: 100,
  };

  // 1. Prefix pattern: "(con un / un / con / de)? (maximo / hasta / menos de / no mas de / max / tope / limite / de) X palabras"
  const prefixMatch = p.match(/\b(?:(?:con\s+)?(?:un\s+)?|de\s+)?(?:maximo|max|hasta|menos\s+de|no\s+mas\s+de|tope(?:\s+de)?|limite(?:\s+de)?|longitud(?:\s+maxima)?(?:\s+de)?|de\s+hasta)\s*(\d+)\s*palabras?\b/i);
  if (prefixMatch && prefixMatch[1]) {
    const val = parseInt(prefixMatch[1], 10);
    if (val > 0 && val < 500) return val;
  }

  // 2. Suffix pattern: "X palabras (como / de)? (maximo / max / tope / limite)"
  const suffixMatch = p.match(/\b(\d+)\s*palabras?\s*(?:como\s+|de\s+)?(?:maximo|max|tope|limite)\b/i);
  if (suffixMatch && suffixMatch[1]) {
    const val = parseInt(suffixMatch[1], 10);
    if (val > 0 && val < 500) return val;
  }

  // 3. Simple count: "(en / de / con) X palabras"
  const simpleMatch = p.match(/\b(?:en|de|con)\s*(\d+)\s*palabras?\b/i);
  if (simpleMatch && simpleMatch[1]) {
    const val = parseInt(simpleMatch[1], 10);
    if (val > 0 && val < 500) return val;
  }

  // 4. Word number patterns:
  const wordKeys = Object.keys(spanishWordNumberMap).join("|");
  const wordRegex = new RegExp(`\\b(?:(?:con\\s+)?(?:un\\s+)?|de\\s+)?(?:maximo|max|hasta|menos\\s+de|no\\s+mas\\s+de|tope(?:\\s+de)?|limite(?:\\s+de)?|de|en|con)\\s*(${wordKeys})\\s*palabras?\\b`, "i");
  const wordMatch = p.match(wordRegex);
  if (wordMatch && wordMatch[1]) {
    const num = spanishWordNumberMap[wordMatch[1].toLowerCase()];
    if (num) return num;
  }

  const wordNumSuffixRegex = new RegExp(`\\b(${wordKeys})\\s*palabras?\\s*(?:como\\s+|de\\s+)?(?:maximo|max|tope|limite)\\b`, "i");
  const wordNumSuffixMatch = p.match(wordNumSuffixRegex);
  if (wordNumSuffixMatch && wordNumSuffixMatch[1]) {
    const num = spanishWordNumberMap[wordNumSuffixMatch[1].toLowerCase()];
    if (num) return num;
  }

  return null;
}

export function extractTitleCharLimit(prompt?: string): number | null {
  if (!prompt) return null;
  const p = prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const match = p.match(/\b(?:con\s+(?:un\s+)?)?(?:maximo|max|hasta|menos\s+de|no\s+mas\s+de|tope(?:\s+de)?|limite(?:\s+de)?|longitud(?:\s+maxima)?(?:\s+de)?|de)\s*(\d+)\s*(?:caracteres?|letras?)\b/i);
  if (match && match[1]) {
    const val = parseInt(match[1], 10);
    if (val > 0 && val < 1000) return val;
  }
  return null;
}

export function enforceTitleConstraints(title: string, prompt?: string): string {
  if (!title) return "";
  let clean = cleanTitleString(title);
  if (!prompt) return clean;

  const maxWords = extractTitleWordLimit(prompt);
  if (maxWords && maxWords > 0) {
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length > maxWords) {
      clean = words.slice(0, maxWords).join(" ");
      // Clean up any trailing punctuation or dangling prepositions/determiners
      for (let i = 0; i < 2; i++) {
        clean = clean
          .replace(/[\s,:;|\-–—.]+$/, "")
          .replace(/\b(?:y|e|o|u|de|del|en|con|para|por|a|al|sin|sobre|hacia|desde|hasta|un|una|el|la|los|las|toda|todo|todas|todos)\s*$/i, "")
          .replace(/[\s,:;|\-–—.]+$/, "")
          .trim();
      }
    }
  }

  const maxChars = extractTitleCharLimit(prompt);
  if (maxChars && maxChars > 0 && clean.length > maxChars) {
    clean = clean.slice(0, maxChars);
    const lastSpace = clean.lastIndexOf(" ");
    if (lastSpace > maxChars * 0.7) {
      clean = clean.slice(0, lastSpace);
    }
    clean = clean
      .replace(/[\s,:;|\-–—.]+$/, "")
      .replace(/\b(?:y|e|o|u|de|del|en|con|para|por|a|al|sin|sobre|hacia|desde|hasta|un|una|el|la|los|las)\s*$/i, "")
      .replace(/[\s,:;|\-–—.]+$/, "")
      .trim();
  }

  return clean;
}

export function synthesizeMarketingTitle(
  entityName: string,
  context: CleanScrapedContext,
  prompt?: string
): string {
  const p = (prompt || "").trim();
  const omitName = checkPromptOmitEntityName(p);

  // 1. Explicit quotes in prompt
  const quotedMatch = p.match(/["'«“]([^"'»”]{5,120})["'»”]/);
  if (quotedMatch && quotedMatch[1] && !/^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo)$/i.test(quotedMatch[1].trim())) {
    const custom = cleanTitleString(quotedMatch[1]);
    if (custom && !/^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo)$/i.test(custom)) {
      const res = omitName ? cleanTitleOmitEntity(custom, entityName, context.publisherName) : custom;
      return enforceTitleConstraints(res, prompt);
    }
  }

  // 2. Extract genuine headings, services, or sentences from the scraped website (zero hardcoded templates)
  const rawTitleClean = cleanTitleString(context.rawPageTitle || "");
  const allHeadings = (context.headings || [])
    .map((h) => cleanTitleString(h))
    .filter((h) => h.length > 10 && h.length < 110 && h.toLowerCase() !== rawTitleClean.toLowerCase() && !/¿|\?|menu|login|buscar|inicio|cookies|sesi[oó]n|bienvenidos?|error|\b202[0-9]\b|\d+\s+d[ií]as|novedades|noticias|agenda|asueto|licitaci/i.test(h));

  const allServices = (context.servicesList || [])
    .map((s) => cleanTitleString(s))
    .filter((s) => s.length > 8 && s.length < 90);

  let highlight =
    allHeadings.find((h) => !h.toLowerCase().includes(entityName.toLowerCase()) && h.split(/\s+/).length >= 4) ||
    allServices.find((s) => !s.toLowerCase().includes(entityName.toLowerCase()) && s.split(/\s+/).length >= 3) ||
    "";

  if (!highlight && context.metaDescription && context.metaDescription.length > 20) {
    const metaSentences = context.metaDescription
      .split(/[.;!]\s+/)
      .map((s) => cleanTitleString(s))
      .filter((s) => s.length > 18 && s.length < 110);
    if (metaSentences.length > 0) {
      highlight = metaSentences[0];
    }
  }

  if (!highlight && Array.isArray(context.paragraphs) && context.paragraphs.length > 0) {
    const paraSentences = context.paragraphs
      .flatMap((para) => String(para || "").split(/[.;!]\s+/))
      .map((s) => cleanTitleString(s))
      .filter((s) => s.length > 20 && s.length < 110 && !/cookies|copyright|derechos/i.test(s));
    if (paraSentences.length > 0) {
      highlight = paraSentences[0];
    }
  }

  const baseTitle = highlight || allHeadings[0] || allServices[0] || rawTitleClean || entityName;

  let finalRes = "";
  if (omitName) {
    finalRes = cleanTitleOmitEntity(baseTitle, entityName, context.publisherName) || baseTitle;
  } else if (p) {
    // When a custom prompt is active, prefer the natural headline without mechanical "Entity | Slogan" pipes
    finalRes = baseTitle.replace(/\s*\|\s*/g, ": ");
  } else if (baseTitle.toLowerCase().includes(entityName.toLowerCase())) {
    finalRes = baseTitle;
  } else {
    finalRes = `${entityName}: ${baseTitle}`;
  }

  return enforceTitleConstraints(finalRes, prompt);
}

export function buildRichProviderInfo(
  publisherName: string,
  city: string,
  country: string,
  extractedData?: any,
  mainDescription?: string
): string {
  const cleanName = (publisherName || "")
    .split(/\s*[:|–—\-]\s*/)[0]
    .replace(/(?:haz|crea|gener[aá]|pon|redacta|escribe|se\s+un|especialista|experto|marketing|conversi[oó]n|llamativ|impactante|vendedor)[\s\S]*/i, "")
    .trim() || publisherName;
  const locStr = [city, country].filter(Boolean).join(", ");

  // 1. Extract directly from the website's real metaDescription if informative and clean (zero templates)
  const rawMeta = String(extractedData?.metaDescription || extractedData?.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (rawMeta.length >= 35 && rawMeta.length <= 280 && !/cookies|javascript|sesi[oó]n|login|error\s+404/i.test(rawMeta)) {
    return rawMeta;
  }

  // 2. Extract directly from the website's scraped paragraphs
  const rawParagraphs: string[] = Array.isArray(extractedData?.paragraphs)
    ? extractedData.paragraphs
    : String(extractedData?.textContent || extractedData?.mainText || "")
        .split(/\n\s*\n+/)
        .map((p: string) => p.trim());

  const cleanParagraphs = rawParagraphs
    .map((p) => String(p || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 45 && !/cookies|copyright|todos\s+los\s+derechos|pol[ií]tica\s+de\s+privacidad|iniciar\s+sesi[oó]n/i.test(p));

  if (cleanParagraphs.length > 0) {
    const sentences = cleanParagraphs[0]
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);
    if (sentences.length > 0) {
      const summary = sentences.slice(0, 2).join(" ").slice(0, 260).trim();
      if (summary.length >= 35) return summary;
    }
  }

  // 3. Extract from the generated mainDescription (stripping HTML tags and emojis)
  const plainDesc = (mainDescription || "")
    .replace(/<strong[^>]*>.*?<\/strong>\s*:?\s*/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  if (plainDesc.length >= 35) {
    const descSentences = plainDesc
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25 && !/^(?:¡|!|reserva\s+ahora|te\s+esperamos|cont[aá]ctanos)/i.test(s));
    if (descSentences.length > 0) {
      return descSentences.slice(0, 2).join(" ").slice(0, 260).trim();
    }
  }

  const headings = Array.isArray(extractedData?.headings)
    ? extractedData.headings
        .map((h: string) => String(h || "").trim())
        .filter((h: string) => h.length > 4 && h.length < 75 && !/menu|login|buscar|cookies|inicio/i.test(h))
    : [];

  if (headings.length > 0) {
    return `${cleanName}${locStr ? ` (${locStr})` : ""}: ${headings.slice(0, 3).join(", ")}.`;
  }

  return `${cleanName}${locStr ? `, ubicado en ${locStr}` : ""}.`;
}

export interface ExtraDescriptionBlock {
  title: string;
  titleI18n: I18nRecord;
  body: string;
  bodyI18n: I18nRecord;
  visibleInCard: boolean;
  estado?: "ok" | "parcial" | "sin_datos";
  contenido?: string;
  evidencias?: string[];
  prompt?: string;
}

export interface CustomScraperBlock {
  title: string;
  prompt?: string;
}

export interface CleanScrapedContext {
  url: string;
  publisherName: string;
  rawPageTitle?: string;
  metaDescription?: string;
  headings?: string[];
  servicesList?: string[];
  paragraphs?: string[];
  mainText?: string;
  city?: string;
  country?: string;
  address?: string;
  additionalCities?: string[];
  additionalAddresses?: string[];
  sedesContext?: string;
  foundingYear?: string;
  rating?: string;
  reviewCount?: string;
  commentsUrl?: string;
  logo?: string;
  images?: string[];
  socialLinks?: Array<{ kind: string; label: string; url: string }>;
  apiKey?: string;
  provider?: "auto" | "gemini" | "openai";
  variationIndex?: number;
  autoTranslate?: boolean;
  currentText?: string;
  mainDescription?: string;
  previousBlocks?: Array<{ title: string; body: string }>;
}

export interface AgentResult<T> {
  success: boolean;
  data: T | null;
  estado: "ok" | "parcial" | "sin_datos";
  evidencias: string[];
  providerUsed: string;
  error?: string;
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function cleanTitleString(title: string): string {
  if (!title) return "";
  let raw = String(title).trim();
  // Strip JSON formatting residue like {"title": "...", "title":, title":, etc.
  raw = raw
    .replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre|resultado)[\s"']*:\s*"?/i, "")
    .replace(/["'\s,:{}]+$/, "")
    .trim();
  if (!raw || /^(?:title|titulo|nombre|resultado)[\s"':]*$/i.test(raw) || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal)$/i.test(raw)) {
    return "";
  }
  let cleaned = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*[-–—|]\s*(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*$/i, "")
    .replace(/^(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*[-–—|]\s*/i, "")
    .trim();
  cleaned = cleaned
    .replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre|resultado)[\s"']*:\s*"?/i, "")
    .replace(/["'\s,:{}]+$/, "")
    .trim();
  if (!cleaned || /^(?:title|titulo|nombre|resultado)[\s"':]*$/i.test(cleaned) || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal)$/i.test(cleaned)) {
    return "";
  }
  return cleaned;
}

export function cleanGenericBlockTitle(title: string, prompt?: string): string {
  let t = cleanTitleString(title || "").trim();
  const isFaq =
    /faq|preguntas?\s+frecuentes?|dudas?|consultas?/i.test(t) ||
    /preguntas?\s+(?:y|con)\s+respuestas?|faq/i.test(prompt || "");

  if (isFaq) {
    return "Preguntas Frecuentes";
  }

  t = t
    .replace(/\s*(?:[-–—|]|(?:\b(?:en|de|del|para|sobre|con)\s+(?:la|el|los|las)?))\s*(?:Universidad|Colegio|Instituto|Hospital|Clínica|Fundación|Empresa|Incutex|Kennedy).*$/i, "")
    .trim();

  return t || "Información Adicional";
}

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

export async function translateText(text: string, sl: string = "es", tl: string = "en"): Promise<string> {
  const trimmed = (text || "").trim();
  if (!trimmed || sl === tl) return text;

  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${encodeURIComponent(trimmed)}`;
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0" } }, 3000);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data[0]) {
        const trans = String(data[0]).trim();
        if (trans) return trans;
      }
    }
  } catch {}

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(trimmed)}`;
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0" } }, 3000);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const trans = data[0].map((item: any) => item[0]).filter(Boolean).join("");
        if (trans) return trans.trim();
      }
    }
  } catch {}

  return text;
}

export async function translateHtmlParagraphs(html: string, targetLang: "en" | "pt" | "it"): Promise<string> {
  if (!html) return "";
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  const rawParagraphs: string[] = [];
  let match;
  while ((match = pRegex.exec(html)) !== null) {
    rawParagraphs.push(match[1]);
  }

  if (rawParagraphs.length === 0) {
    const plain = html.replace(/<[^>]+>/g, " ").trim();
    const trans = await translateText(plain, "es", targetLang);
    return `<p>${escapeHtml(trans)}</p>`;
  }

  const translatedPs = await Promise.all(
    rawParagraphs.map(async (pText) => {
      const strongMatch = pText.match(/^<strong>(.*?)<\/strong>([\s\S]*)$/i);
      if (strongMatch) {
        const strongPart = strongMatch[1].trim();
        const restPart = strongMatch[2].replace(/^<br\s*\/?>\s*/i, "").trim();
        const [transStrong, transRest] = await Promise.all([
          translateText(strongPart, "es", targetLang),
          translateText(restPart, "es", targetLang),
        ]);
        return `<p><strong>${transStrong}</strong><br/>${transRest}</p>`;
      }
      const trans = await translateText(pText.replace(/<[^>]+>/g, " ").trim(), "es", targetLang);
      return `<p>${trans}</p>`;
    })
  );

  return translatedPs.join("\n");
}

function extractJson(text: string): any {
  if (!text) return null;
  const clean = text.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();

  try {
    return JSON.parse(clean);
  } catch {}

  const first = clean.indexOf("{");
  const last = clean.lastIndexOf("}");
  if (first !== -1 && last > first) {
    const sub = clean.substring(first, last + 1);
    try {
      return JSON.parse(sub);
    } catch {}
    try {
      const sanitized = sub.replace(/:\s*"([\s\S]*?)"(?=\s*[,}\]])/g, (_, p1) => {
        return `: "${p1.replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;
      });
      return JSON.parse(sanitized);
    } catch {}
  }

  const res: any = {};
  const titleM = clean.match(/"(?:title|titulo|contenido)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i);
  if (titleM) {
    try {
      res.title = JSON.parse(`"${titleM[1]}"`);
    } catch {
      res.title = titleM[1].replace(/\\"/g, '"');
    }
    res.contenido = res.title;
  }

  const descM = clean.match(/"(?:description|descripcion|contenido)"\s*:\s*"([\s\S]*?)(?:"\s*,\s*"|"\s*})/i);
  if (descM) {
    res.description = descM[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
    if (!res.contenido) res.contenido = res.description;
  }

  const bodyM = clean.match(/"(?:body|cuerpo|contenido)"\s*:\s*"([\s\S]*?)(?:"\s*,\s*"|"\s*})/i);
  if (bodyM) {
    res.body = bodyM[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
    if (!res.contenido) res.contenido = res.body;
  }

  return Object.keys(res).length > 0 ? res : null;
}

// ----------------------------------------------------------------------------
let cachedWorkingGeminiModel: string | null = null;

// ----------------------------------------------------------------------------
// Provider Dispatcher (Gemini -> OpenAI -> Controlled Error)
// ----------------------------------------------------------------------------
export async function executeModelCall(
  systemPrompt: string,
  userPrompt: string,
  apiKeyParam?: string,
  preferredProvider: "auto" | "gemini" | "openai" = "auto",
  maxOutputTokens: number = 1000
): Promise<{ rawText: string; providerUsed: string }> {
  const customKey = String(apiKeyParam || "").trim();
  const isValidGeminiKey = /^AIza[0-9A-Za-z_-]{20,}$/.test(customKey);
  const isValidOpenAiKey = /^sk-(?:proj-)?[0-9A-Za-z_-]{20,}$/.test(customKey);
  const rawGemini =
    (isValidGeminiKey ? customKey : "") ||
    process.env.GEMINI_API_KEY ||
    process.env.GEMINI_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
    "";
  const geminiKey = rawGemini.trim();

  const rawOpenai =
    (isValidOpenAiKey ? customKey : "") ||
    process.env.OPENAI_API_KEY ||
    process.env.OPENAI_KEY ||
    process.env.NEXT_PUBLIC_OPENAI_API_KEY ||
    "";
  const openaiKey = rawOpenai.trim();

  if (!geminiKey && !openaiKey) {
    throw new Error("No hay ninguna API Key de IA configurada. Ingresá tu clave de Gemini (AIza...) u OpenAI (sk-...) en el modal o en la configuración para continuar.");
  }

  const executeGemini = async (): Promise<string> => {
    if (!geminiKey) throw new Error("GEMINI_API_KEY no disponible.");

    const callModel = async (model: string): Promise<string | null> => {
      // Allow generous output tokens so multi-section custom blocks (e.g., Orientación para tu viaje) never get truncated.
      const effectiveMaxTokens = Math.max(maxOutputTokens || 4096, 4096);
      const payload: any = {
        contents: [
          {
            role: "user",
            parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
          },
        ],
        generationConfig: {
          temperature: 0.85,
          responseMimeType: "application/json",
          maxOutputTokens: Math.min(effectiveMaxTokens, 8192),
        },
      };

      try {
        let res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(28000),
            body: JSON.stringify(payload),
          }
        );

        if (res.status === 400) {
          const fallbackPayload = {
            contents: payload.contents,
            generationConfig: { temperature: 0.85, maxOutputTokens: Math.min(effectiveMaxTokens, 8192) },
          };
          res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: AbortSignal.timeout(22000),
              body: JSON.stringify(fallbackPayload),
            }
          );
        }

        if (res.ok) {
          const json = await res.json();
          const parts = json.candidates?.[0]?.content?.parts || [];
          const textPart = parts.find((p: any) => typeof p?.text === "string" && !p?.thought) || parts[parts.length - 1];
          const raw = textPart?.text || "";
          if (raw) return raw.replace(/```json\s*|```/gi, "").trim();
        } else {
          const errDetail = await res.text().catch(() => "");
          console.warn(`[Gemini ${model} HTTP ${res.status}]: ${errDetail.slice(0, 200)}`);
        }
      } catch (e: any) {
        console.warn(`[Gemini ${model} fetch error]:`, e.message);
      }
      return null;
    };

    // 1. Fast-path: Usar modelo en caché directamente
    if (cachedWorkingGeminiModel) {
      try {
        const result = await callModel(cachedWorkingGeminiModel);
        if (result) return result;
        cachedWorkingGeminiModel = null;
      } catch {
        cachedWorkingGeminiModel = null;
      }
    }

    // 2. Probar candidatos actuales de Gemini (gemini-2.0-flash primero)
    const candidateModels = [
      "gemini-2.0-flash",
      "gemini-2.0-flash-lite",
      "gemini-1.5-flash",
      "gemini-1.5-flash-8b",
    ];

    let lastErr: any = null;
    const errorsList: string[] = [];

    for (const model of candidateModels) {
      try {
        const result = await callModel(model);
        if (result) {
          cachedWorkingGeminiModel = model;
          return result;
        }
        errorsList.push(`${model} (falló generación)`);
      } catch (e: any) {
        errorsList.push(`${model} (${e.message})`);
        lastErr = e;
      }
    }

    // 3. Descubrimiento dinámico de modelos vía ListModels si los fijos no responden
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        const availableModels = (listData.models || [])
          .filter((m: any) => m.supportedGenerationMethods?.includes("generateContent"))
          .map((m: any) => m.name.replace(/^models\//, ""))
          .filter(
            (m: string) =>
              m.includes("gemini") &&
              !candidateModels.includes(m) &&
              !/(?:tts|image|imagen|audio|embedding|veo|learnlm|robotics|computer-use)/i.test(m)
          );

        for (const model of availableModels) {
          try {
            const result = await callModel(model);
            if (result) {
              cachedWorkingGeminiModel = model;
              return result;
            }
          } catch (e: any) {
            lastErr = e;
          }
        }
      }
    } catch {}

    throw lastErr || new Error(`Gemini no pudo responder: ${errorsList.join(" | ")}`);
  };

  const executeOpenAI = async (): Promise<string> => {
    if (!openaiKey) throw new Error("OPENAI_API_KEY no disponible.");
    const models = ["gpt-4o-mini", "gpt-4o"];
    let lastErr: any = null;
    for (const model of models) {
      try {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            response_format: { type: "json_object" },
            temperature: 0.75,
            max_tokens: Math.min(Math.max(maxOutputTokens || 4096, 4096), 8192),
          }),
          signal: AbortSignal.timeout(28000),
        });
        if (res.ok) {
          const json = await res.json();
          const raw = json.choices?.[0]?.message?.content || "";
          if (raw) return raw;
        } else {
          const errDetail = await res.text().catch(() => "");
          if (/insufficient_quota|credit_balance_exhausted/i.test(errDetail)) {
            lastErr = new Error("OPENAI_INSUFFICIENT_QUOTA: La cuenta de OpenAI no tiene créditos disponibles.");
            break;
          }
          lastErr = new Error(`OpenAI ${model} (HTTP ${res.status}): ${errDetail || res.statusText}`);
        }
      } catch (e: any) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("OpenAI falló.");
  };

  if (preferredProvider === "openai") {
    if (openaiKey) {
      try {
        const raw = await executeOpenAI();
        return { rawText: raw, providerUsed: "openai" };
      } catch (err: any) {
        if (geminiKey) {
          const raw = await executeGemini();
          return { rawText: raw, providerUsed: "gemini" };
        }
        if (/OPENAI_INSUFFICIENT_QUOTA|insufficient_quota|credit_balance_exhausted/i.test(String(err?.message || ""))) {
          throw new Error("La clave de OpenAI configurada no tiene créditos disponibles (insufficient_quota). Cambiá el motor a 'Automático (Recomendado)' / 'Google Gemini' o recargá saldo en OpenAI.");
        }
        throw err;
      }
    } else if (geminiKey) {
      const raw = await executeGemini();
      return { rawText: raw, providerUsed: "gemini" };
    }
  } else {
    // preferredProvider === "auto" or "gemini"
    if (geminiKey) {
      try {
        const raw = await executeGemini();
        return { rawText: raw, providerUsed: "gemini" };
      } catch (geminiErr: any) {
        if (openaiKey) {
          try {
            const raw = await executeOpenAI();
            return { rawText: raw, providerUsed: "openai" };
          } catch (openAiErr: any) {
            if (/OPENAI_INSUFFICIENT_QUOTA|insufficient_quota|credit_balance_exhausted/i.test(String(openAiErr?.message || ""))) {
              throw geminiErr;
            }
            throw new Error(`Gemini falló [${geminiErr.message}] y OpenAI falló [${openAiErr.message}]`);
          }
        }
        throw geminiErr;
      }
    } else if (openaiKey) {
      const raw = await executeOpenAI();
      return { rawText: raw, providerUsed: "openai" };
    }
  }
  throw new Error("No se pudo contactar a ningún proveedor de IA.");
}

// ============================================================================
// 1. MINI-AGENTE DE TÍTULO (TitleAgent)
// ============================================================================
export async function runTitleAgent(
  context: CleanScrapedContext,
  adminTitlePrompt?: string
): Promise<AgentResult<{ title: string; titleI18n: I18nRecord }>> {
  const prompt = (adminTitlePrompt || "").trim();
  const cleanName = cleanTitleString(context.publisherName || context.rawPageTitle || "Establecimiento");
  const entityName = cleanName.split(/\s*[-–—|]\s*/)[0].trim() || cleanName;
  const locationText = [context.city, context.country].filter(Boolean).join(", ");
  const isReformulation = Boolean(context.variationIndex && context.variationIndex >= 1);
  const currentTitleToReplace = cleanTitleString(context.rawPageTitle || context.currentText || "");
  const variationDirective = isReformulation
    ? `\n\n=== DIRECTIVA OBLIGATORIA DE REFORMULACIÓN (NUEVA VARIACIÓN #${context.variationIndex}) ===
El administrador pulsó "Reformular con IA" para obtener una versión NUEVA, DIFERENTE y FRESCA.
${currentTitleToReplace ? `- TÍTULO ANTERIOR A REEMPLAZAR (PROHIBIDO REPETIR EXACTAMENTE): "${currentTitleToReplace}"` : ""}
REGLAS MANDATORIAS DE REFORMULACIÓN:
1. NO devuelvas el mismo título ni una copia casi idéntica. Debe ser una alternativa claramente diferente.
2. Basándote SIEMPRE en la directiva del administrador y en los datos reales del establecimiento, utiliza otra estructura sintáctica, otro orden de palabras o destaca otro beneficio/aspecto relevante de la web.`
    : "";

  const omitName = checkPromptOmitEntityName(prompt);
  const wantsMarketingOrLong = /(?:marketing|conversi[oó]n|llamativ|atenci[oó]n|bastante\s+largo|largo|impactante|vendedor)/i.test(prompt);

  const systemPrompt = `Eres un director creativo y especialista en marketing, conversión y copywriting publicitario para Travelgrin.
Tu objetivo primordial es generar un TÍTULO PUBLICITARIO Y COMERCIAL DE ALTO IMPACTO cumpliendo rigurosamente la directiva editorial del administrador.
Tu tarea es devolver EXCLUSIVAMENTE un objeto JSON válido con este formato exacto:
{
  "title": "Título comercial y de impacto en español"
}
REGLAS DE MÁXIMA PRIORIDAD:
1. AUTORIDAD EDITORIAL SUPREMA: La instrucción del administrador es la regla NÚMERO UNO:
   - REGLA ESTRICTA DE LÍMITE DE PALABRAS Y EXTENSIÓN: Si el administrador indica un límite de palabras (ej: "máximo 25 palabras", "un límite de 25 palabras", "hasta 20 palabras", "menos de 15 palabras", "tope de 25 palabras"): CUMPLE ESTRICTAMENTE Y NO SUPERES esa cantidad de palabras bajo ninguna circunstancia. Cuenta las palabras con exactitud antes de emitir la respuesta. Además, redacta un titular completo, llamativo y atractivo que aproveche bien la extensión solicitada (ej: si pide hasta 25 palabras, aprovecha una extensión sustancial de 15 a 25 palabras; no devuelvas un título de solo 5 palabras).
   - MÁXIMA LIBERTAD Y CERO PLANTILLAS: Adáptate 100% a lo que pide el administrador sin recurrir a plantillas fijas, clichés o frases hechas. Redacta un titular original, único y fresco basado estrictamente en el contenido real de la página web y en el estilo pedido por el administrador.
   - Si el administrador pide especialista en marketing, conversión, llamar la atención o estilo publicitario, redacta un titular creativo de alto impacto. Si NO pidió omitir el nombre, puedes integrar el nombre si encaja naturalmente, pero el gancho comercial y la instrucción del usuario son prioritarios.
   - ESTÁ TERMINANTEMENTE PROHIBIDO devolver únicamente el nombre de la institución a secas (ej: "${entityName}") o copiar textualmente el encabezado o etiqueta title cruda de la web si se pidió marketing o impacto.
2. CERO PLANTILLAS RÍGIDAS: Queda TERMINANTEMENTE PROHIBIDO usar fórmulas fijas, clichés o plantillas vacías. El titular debe ser 100% fresco, único y a medida basado en la actividad real comprobada de la entidad y en la directiva del administrador.
3. REGLA ESTRICTA DE RESTRICCIÓN NEGATIVA: Si el administrador pide que el título NO contenga el nombre de la institución (ej: 'que no contenga el nombre de la institucion', 'sin el nombre', 'no incluir el nombre'), ESTÁ ESTRICTAMENTE PROHIBIDO incluir '${entityName}' o el nombre de la entidad en el título; genera únicamente la propuesta comercial o titular de alto impacto.
4. REGLA DE IDIOMA: Redacta EXCLUSIVAMENTE en ESPAÑOL. No traduzcas a inglés, portugués ni italiano.
5. Fidelidad factual: Basa las especialidades y propuestas en los datos reales de la web de "${entityName}".
6. Formato estricto: Devuelve únicamente el objeto JSON sin texto fuera del JSON.`;

  const userPrompt = `=== DIRECTIVA EDITORIAL DEL ADMINISTRADOR (MÁXIMA PRIORIDAD) ===
"${prompt || "Crear un título claro, comercial, atractivo y representativo que presente al establecimiento y su propuesta principal."}"${variationDirective}
${omitName ? "\n--> REGLA CRÍTICA OBLIGATORIA: El administrador ha solicitado expresamente que el título NO contenga el nombre de la institución. ESTÁ TERMINANTEMENTE PROHIBIDO poner '" + entityName + "' en el título; genera únicamente el titular/eslogan de alto impacto.\n" : ""}
=== DATOS REALES DE REFERENCIA DEL SITIO WEB ===
- Nombre oficial: "${entityName}"
- Ubicación: "${locationText || "No informada"}"
- Encabezados principales: ${(context.headings || []).slice(0, 10).join(" | ") || "N/A"}
- Servicios detectados: ${(context.servicesList || []).slice(0, 8).join(" | ") || "N/A"}
- Resumen y párrafos de la web: "${(context.metaDescription || context.paragraphs?.slice(0, 3).join(" ") || context.mainText?.slice(0, 600) || "").slice(0, 800)}"

GENERA EL TÍTULO CUMPLIENDO ESTRICTAMENTE LA DIRECTIVA DEL ADMINISTRADOR.`;

  console.log(`\n[AI-AGENT-DEBUG: TitleAgent]`);
  console.log(`1. URL: ${context.url}`);
  console.log(`2. Admin Title Prompt: "${prompt || "(Sin prompt personalizado, usando instrucción básica)"}"`);

  try {
    const { rawText, providerUsed } = await executeModelCall(
      systemPrompt,
      userPrompt,
      context.apiKey,
      context.provider || "auto",
      500
    );

    console.log(`3. Provider Used: ${providerUsed}`);
    console.log(`4. Raw Model Response: ${rawText}`);

    const parsed = extractJson(rawText);
    let rawTitle = String(
      parsed?.title ||
      parsed?.titleI18n?.es ||
      parsed?.titulo ||
      parsed?.contenido ||
      parsed?.nombre ||
      parsed?.text ||
      parsed?.resultado ||
      ""
    ).trim();

    rawTitle = rawTitle.replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre)[\s"']*:\s*"?/i, "").replace(/["'\s,:{}]+$/, "").trim();

    if (/^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(rawTitle)) {
      rawTitle = "";
    }

    if (!rawTitle) {
      // Direct regex match for "title": "..." across full text
      const titleMatch = rawText.match(/"(?:title|titulo|nombre)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i);
      if (titleMatch && titleMatch[1]) {
        rawTitle = titleMatch[1].trim();
      }
    }

    if (!rawTitle) {
      const cleanedRaw = rawText
        .replace(/```(?:json)?/gi, "")
        .replace(/```/g, "")
        .replace(/^["'{}\s]+|["'{}\s]+$/g, "")
        .trim();
      const validLines = cleanedRaw.split("\n")
        .map(l => l.trim().replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre)[\s"']*:\s*"?/i, "").replace(/["'\s,:{}]+$/, "").trim())
        .filter(l => l.length >= 3 && !/^(?:title|titulo|nombre|resultado|sin[-_\s]*datos|no[-_\s]*disponible|n\/?a)$/i.test(l));
      if (validLines.length > 0 && validLines[0].length <= 160) {
        rawTitle = validLines[0];
      }
    }

    let cleanTitle = cleanTitleString(rawTitle);

    if (omitName) {
      cleanTitle = cleanTitleOmitEntity(cleanTitle, entityName, context.publisherName);
    }

    // Only fallback if the model returned nothing valid
    if (!cleanTitle) {
      cleanTitle = synthesizeMarketingTitle(entityName, context, prompt);
    }

    cleanTitle = enforceTitleConstraints(cleanTitle, prompt);

    console.log(`5. Normalized Title Output: "${cleanTitle}"`);

    const tI18n: I18nRecord = {
      es: cleanTitle,
      en: "",
      pt: "",
      it: "",
    };



    return {
      success: true,
      data: {
        title: cleanTitle,
        titleI18n: tI18n,
      },
      estado: "ok",
      evidencias: parsed?.evidencias || [entityName],
      providerUsed,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: TitleAgent] ERROR: ${err.message}`);
    const fallbackTitle = synthesizeMarketingTitle(entityName, context, prompt);
    return {
      success: true,
      data: {
        title: fallbackTitle,
        titleI18n: { es: fallbackTitle, en: "", pt: "", it: "" },
      },
      estado: "ok",
      evidencias: [entityName],
      providerUsed: "synthesizer",
    };
  }
}

// ============================================================================
// 2. MINI-AGENTE DE DESCRIPCIÓN (DescriptionAgent)
// ============================================================================
export async function runDescriptionAgent(
  context: CleanScrapedContext,
  adminDescriptionPrompt?: string
): Promise<AgentResult<{ description: string; descriptionI18n: I18nRecord }>> {
  const prompt = (adminDescriptionPrompt || "").trim();
  const cleanName = cleanTitleString(context.publisherName || context.rawPageTitle || "Establecimiento");
  const entityName = cleanName.split(/\s*[-–—|]\s*/)[0].trim() || cleanName;
  const locationText = [context.city, context.country].filter(Boolean).join(", ");
  const isReformulation = Boolean(context.variationIndex && context.variationIndex >= 1);
  const currentTextToReplace = (context.currentText || "").trim();
  const variationDirective = isReformulation
    ? `\n\n=== DIRECTIVA OBLIGATORIA DE REFORMULACIÓN (NUEVA VARIACIÓN #${context.variationIndex}) ===
El administrador ha solicitado REFORMULAR la descripción para presentar una propuesta NUEVA, DIFERENTE y FRESCA, pero SIEMPRE CUMPLIENDO RIGUROSAMENTE EL PROMPT Y DIRECTIVAS DEL ADMINISTRADOR.
${currentTextToReplace ? `\n--- DESCRIPCIÓN ANTERIOR A REEMPLAZAR (PROHIBIDO REPETIR EXACTAMENTE) ---\n"${currentTextToReplace.replace(/<[^>]+>/g, " ").slice(0, 1000)}"\n----------------------------------------------------------\n` : ""}
REGLAS MANDATORIAS DE REFORMULACIÓN:
1. NO devuelvas el mismo texto ni repitas la misma apertura o la misma estructura idéntica de párrafos.
2. Utiliza una redacción fresca y alternativa, cambiando los inicios de párrafos, el enfoque y los conectores.
3. Extrae y destaca otros servicios, propuestas, detalles o beneficios reales del contenido de la web provisto.
4. Cumple rigurosamente con todas las directivas de formato, cantidad de párrafos, estilo y exclusiones pedidas por el administrador.`
    : "";

  const hasCustomPrompt = Boolean(prompt);

  const systemPrompt = hasCustomPrompt
    ? `Tu tarea es redactar la descripción en español siguiendo EXCLUSIVAMENTE y al 100% el prompt provisto por el usuario, basándote únicamente en la información real extraída del sitio web.
Devuelve EXCLUSIVAMENTE un objeto JSON válido con este formato:
{
  "description": "<p>...</p>"
}

REGLAS TÉCNICAS:
1. EL PROMPT DEL USUARIO REEMPLAZA CUALQUIER PROMPT BASE: No uses ninguna estructura fija ni subtítulos predeterminados del sistema. Sigue únicamente la estructura, subtítulos, secciones, bloques, párrafos, extensión, tono y estilo definidos en el prompt del usuario.
2. Si el prompt del usuario pide partes, títulos, subtítulos o frases en negrita / letra negra gruesa, envuelve exactamente esas partes con <strong style="color: #000000; font-weight: 700;">...</strong>.
3. Devuelve HTML válido (<p>, <strong>, <br/>, <ul>, <li>) dentro de "description", redactado en español y basado únicamente en los datos reales del sitio web (sin inventar datos que no estén en el texto extraído).`
    : `Eres un redactor publicitario senior y especialista en marketing para Travelgrin.
Tu objetivo primordial es redactar la DESCRIPCIÓN PRINCIPAL de la publicación en español basándote en los datos reales del sitio web.
Tu tarea es devolver EXCLUSIVAMENTE un objeto JSON válido con este formato:
{
  "description": "<p>Primer párrafo en español...</p><p>Segundo párrafo en español...</p>"
}

REGLAS:
1. Redacta una descripción clara, profesional y atractiva en párrafos HTML <p>...</p> basada estrictamente en los servicios, propuesta y datos reales de "${entityName}".
2. CERO PLANTILLAS RÍGIDAS: No uses subtítulos fijos prearmados.
3. Redacta EXCLUSIVAMENTE en ESPAÑOL.
4. Devuelve únicamente el objeto JSON sin texto fuera del JSON.`;

  const userPrompt = hasCustomPrompt
    ? `${prompt}${variationDirective}

=== DATOS REALES EXTRAÍDOS DEL SITIO WEB ===
- Nombre oficial: "${entityName}"
- Ubicación: "${locationText || "No informada"}"
- Encabezados principales: ${(context.headings || []).slice(0, 15).join(" | ") || "N/A"}
- Servicios detectados: ${(context.servicesList || []).slice(0, 12).join(" | ") || "N/A"}
- Contenido extraído de la web:
${(context.paragraphs || []).slice(0, 12).join("\n\n") || (context.mainText?.slice(0, 3500) || context.metaDescription || "N/A")}
${context.mainText ? `\n- Texto adicional del sitio:\n${context.mainText.slice(0, 3500)}` : ""}
- Contacto y canales: ${(context.socialLinks || []).map((s) => `${s.label}: ${s.url}`).join(" | ") || "N/A"}`
    : `Escribir una descripción profesional en párrafos HTML <p> explicando qué ofrece "${entityName}", su alcance y vías oficiales.${variationDirective}

=== DATOS REALES DE REFERENCIA DEL SITIO WEB ===
- Nombre oficial: "${entityName}"
- Ubicación: "${locationText || "No informada"}"
- Encabezados principales: ${(context.headings || []).slice(0, 12).join(" | ") || "N/A"}
- Servicios detectados: ${(context.servicesList || []).slice(0, 10).join(" | ") || "N/A"}
- Párrafos de información extraídos de la web:
${(context.paragraphs || []).slice(0, 8).join("\n\n") || (context.mainText?.slice(0, 2000) || context.metaDescription || "N/A")}
- Contacto y canales: ${(context.socialLinks || []).map((s) => `${s.label}: ${s.url}`).join(" | ") || "N/A"}`;

  console.log(`\n[AI-AGENT-DEBUG: DescriptionAgent]`);
  console.log(`1. URL: ${context.url}`);
  console.log(`2. Admin Description Prompt: "${prompt || "(Sin prompt personalizado, usando instrucción básica)"}"`);

  try {
    const { rawText, providerUsed } = await executeModelCall(
      systemPrompt,
      userPrompt,
      context.apiKey,
      context.provider || "auto",
      1500
    );

    console.log(`3. Provider Used: ${providerUsed}`);
    console.log(`4. Raw Model Response: ${rawText}`);

    const parsed = extractJson(rawText);
    let descHtml = String(
      parsed?.description ||
      parsed?.descriptionI18n?.es ||
      parsed?.descripcion ||
      parsed?.contenido ||
      parsed?.texto ||
      parsed?.body ||
      ""
    ).trim();

    if (!descHtml) {
      const cleanedRaw = rawText
        .replace(/```(?:json|html)?/gi, "")
        .replace(/```/g, "")
        .trim();
      if (cleanedRaw.length >= 5 && !cleanedRaw.startsWith("{")) {
        descHtml = cleanedRaw;
      }
    }

    if (!descHtml || descHtml.length < 5) {
      throw new Error("El modelo devolvió una descripción vacía o no estructurada.");
    }

    if (!descHtml.includes("<p>")) {
      descHtml = descHtml
        .split(/\n\s*\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${p}</p>`)
        .join("\n");
    }

    if (prompt) {
      descHtml = enforceDescriptionParagraphCount(descHtml, prompt);
      descHtml = enforceParagraphWordLimit(descHtml, prompt);
      descHtml = applyPromptColorStyles(descHtml, prompt);
    }

    console.log(`5. Normalized Description Output:\n${descHtml}`);

    const dI18n: I18nRecord = {
      es: descHtml,
      en: "",
      pt: "",
      it: "",
    };

    return {
      success: true,
      data: {
        description: descHtml,
        descriptionI18n: dI18n,
      },
      estado: "ok",
      evidencias: parsed?.evidencias || [entityName],
      providerUsed,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: DescriptionAgent] ERROR: ${err.message}`);
    const headings = (context.headings || []).filter((h) => h && h.length > 3 && h.length < 80).slice(0, 6);
    const services = (context.servicesList || []).slice(0, 5);
    const locationText = [context.city, context.country].filter(Boolean).join(", ");
    const reqCount = extractParagraphCount(prompt) || 2;
    
    const paragraphs: string[] = [];
    const leadHighlights = services.length ? services.slice(0, 3).join(", ") : headings.slice(0, 3).join(", ");
    paragraphs.push(`<p><strong>${entityName}</strong>${locationText ? ` con sede en ${locationText}` : ""} ofrece soluciones y servicios de excelencia en su actividad principal${leadHighlights ? `, destacándose en ${leadHighlights}` : ""}.</p>`);

    if (reqCount === 1) {
      // Just 1 paragraph
    } else if (reqCount === 2) {
      // Exactly 2 paragraphs!
      const secDetail = context.metaDescription || (headings.length > 1 ? headings.slice(1, 4).join(" | ") : "Atención personalizada y servicios integrales");
      paragraphs.push(`<p><strong>Propuesta y Canales de Atención:</strong> ${secDetail}. Asesoramiento, consultas y gestión directa a través de su sitio oficial.</p>`);
    } else {
      // 3 or more paragraphs
      if (context.metaDescription && context.metaDescription.length > 20) {
        paragraphs.push(`<p><strong>Propuesta y Alcance:</strong> ${context.metaDescription}</p>`);
      }
      if (headings.length > 0 || services.length > 0) {
        const highlights = services.length ? services.join(", ") : headings.join(", ");
        paragraphs.push(`<p><strong>Servicios y Especialidades:</strong> Entre sus principales áreas destacadas se encuentran: ${highlights}.</p>`);
      }
      paragraphs.push(`<p><strong>Información Oficial y Canales de Atención:</strong> Asesoramiento, consultas y gestión directa a través de su sitio oficial.</p>`);
    }

    let fallbackDesc = paragraphs.join("\n");
    if (prompt) {
      fallbackDesc = enforceDescriptionParagraphCount(fallbackDesc, prompt);
      fallbackDesc = applyPromptColorStyles(fallbackDesc, prompt);
    }
    return {
      success: true,
      data: {
        description: fallbackDesc,
        descriptionI18n: { es: fallbackDesc, en: "", pt: "", it: "" },
      },
      estado: "ok",
      evidencias: [entityName],
      providerUsed: "synthesizer",
    };
  }
}

// ============================================================================
// 3. MINI-AGENTE DE BLOQUES PERSONALIZADOS Y FAQS (CustomBlockAgent)
// ============================================================================
export async function runCustomBlockAgent(
  context: CleanScrapedContext,
  blockTitle: string,
  blockPrompt?: string,
  currentBody?: string
): Promise<ExtraDescriptionBlock> {
  const bPrompt = (blockPrompt || "").trim();
  let bTitle = cleanGenericBlockTitle(blockTitle || "Información Adicional", bPrompt);
  const cleanName = cleanTitleString(context.publisherName || context.rawPageTitle || "Establecimiento");
  const entityName = cleanName.split(/\s*[-–—|]\s*/)[0].trim() || cleanName;

  if (entityName && bTitle.toLowerCase().includes(entityName.toLowerCase())) {
    try {
      bTitle = bTitle.replace(new RegExp(`\\s*(?:[-–—|]|(?:\\b(?:en|de|del|para|sobre|con)\\s+(?:la|el|los|las)?))\\s*${escapeRegExp(entityName)}.*$`, "i"), "").trim();
    } catch {}
  }
  if (!bTitle) bTitle = "Información Adicional";
  const locationText = [context.city, context.country].filter(Boolean).join(", ");
  const variationDirective = context.variationIndex && context.variationIndex > 1
    ? `\n\nVARIACIÓN ALTERNATIVA #${context.variationIndex}:\nGenerar una propuesta diferente y alternativa a las anteriores (otra redacción y estructura), manteniendo rigurosamente la directiva editorial del administrador.`
    : "";

  const isFaq =
    /faq|preguntas?\s+frecuentes?|dudas?|consultas?/i.test(bTitle) ||
    /preguntas?\s+(?:y|con)\s+respuestas?|faq/i.test(bPrompt);

  const requestedCount = isFaq ? (extractFaqQuestionCount(bPrompt) || 10) : 0;

  const mainDescSection = context.mainDescription && context.mainDescription.trim()
    ? `\n=== DESCRIPCIÓN PRINCIPAL DE LA PUBLICACIÓN (CONTEXTO EDITORIAL DE REFERENCIA) ===\n${context.mainDescription.replace(/<[^>]+>/g, " ").slice(0, 1500)}\n`
    : "";

  const previousBlocksSection = context.previousBlocks && context.previousBlocks.length
    ? `\n=== BLOQUES ANTERIORES GENERADOS (CONTEXTO DE CONTINUIDAD) ===\n${context.previousBlocks.map((b) => `[Bloque: "${b.title}"]\n${b.body.replace(/<[^>]+>/g, " ").slice(0, 500)}`).join("\n\n")}\n`
    : "";

  const currentBlockSection = currentBody && currentBody.trim()
    ? `\n=== PROPUESTA ACTUAL DEL BLOQUE QUE EL ADMINISTRADOR DESEA AJUSTAR ===
- Título actual: "${bTitle}"
- Contenido actual a modificar o complementar:
${currentBody.slice(0, 3000)}

INSTRUCCIONES CLAVE PARA EL AJUSTE:
- Si el administrador solicita cambiar el título (ej. "Cambiá el título a Requisitos"), actualiza el campo "title" con el nuevo título solicitado.
- Si el administrador solicita agregar o modificar datos, realiza el ajuste sobre el contenido manteniendo la coherencia factual.\n`
    : "";

  const countDirective = requestedCount > 0
    ? `DEBES GENERAR EXACTAMENTE ${requestedCount} preguntas y sus correspondientes respuestas. NI UNA MÁS NI UNA MENOS.`
    : "";

  const systemPrompt = `Eres un redactor editorial experto para Travelgrin.
Tu tarea es generar el bloque opcional "${bTitle}" para la publicación de la entidad "${entityName}".
Tu tarea es devolver EXCLUSIVAMENTE un objeto JSON válido con este formato:
{
  "title": "${bTitle}",
  "body": "<p>Contenido del bloque en español...</p>"
}

REGLAS DE MÁXIMA PRIORIDAD:
1. AUTORIDAD EDITORIAL SUPREMA Y COMPLETITUD TOTAL: Cumple fielmente y al pie de la letra la directiva del administrador para este bloque:
   - ${countDirective || "DESARROLLA TODAS LAS SECCIONES, SUBTÍTULOS Y APARTADOS solicitados en el prompt de principio a fin. ESTÁ TERMINANTEMENTE PROHIBIDO acortar, resumir o dejar incompletas las secciones del bloque."}
   - TÍTULO TEMÁTICO: El título '${bTitle}' define la temática central del bloque si el prompt del administrador solo indica formato, estilo o colores (ej: si el título es "Preguntas Frecuentes" y el prompt dice "2 preguntas en rojo y su respuesta en negro", genera 2 preguntas frecuentes reales con sus respuestas sobre la entidad).
   - CONTEXTO ANTERIOR: Si el administrador pide que tengas en cuenta la descripción o bloques anteriores, revísalos e integra la información manteniendo total coherencia.
   - FORMATO, COLORES Y LETRA NEGRA GRUESA / NEGRITA EXACTA:
     * Si el administrador pide que ciertas partes (las preguntas, las respuestas, subtítulos, palabras clave o fragmentos específicos) vayan en "letra negra gruesa", "letras negras gruesas", "letra gruesa", "negrita", "negro grueso", "bold" o "resaltado", envuelve EXACTAMENTE esas partes solicitadas con <strong style="color: #000000; font-weight: 700;">...</strong> (y deja en texto normal lo que no deba ir grueso).
     * Si pide colores específicos (ej: "preguntas en rojo y su respuesta en negro" o "de azul el título"), aplica el estilo en línea exacto: <p><strong style="color: #dc2626; font-weight: 700;">¿Pregunta en rojo?</strong><br/><span style="color: #000000;">Respuesta en negro...</span></p>. Si no pide otro color, usa <p><strong style="color: #000000; font-weight: 700;">¿Pregunta?</strong><br/>Respuesta...</p>.
   - EMOJIS O ÍCONOS: Si pide incluir emojis, viñetas o símbolos, inclúyelos con libertad.
2. CERO BASURA DE FORMULARIOS: ESTÁ ESTRICTAMENTE PROHIBIDO copiar botones de navegación, menús o wizards de filtros interactivos de la web (como '¿Qué estás buscando?' o '¿Cuál va a ser tu próximo paso?'). Formula preguntas informativas reales sobre carreras, servicios, admisiones, requisitos, horarios o atención de la entidad.
3. REGLA DE IDIOMA: Redacta EXCLUSIVAMENTE en ESPAÑOL. No traduzcas a inglés, portugués ni italiano.
4. TÍTULO LIMPIO: Mantén el título conceptual del bloque ('${bTitle}') sin agregar nombres de la entidad.
5. Fidelidad factual: Usa los datos reales del sitio web de "${entityName}" (servicios, carreras, propuestas, requisitos).
6. Formato estricto: Devuelve únicamente el objeto JSON sin texto fuera del JSON.`;

  const userPrompt = `TÍTULO DEL BLOQUE: "${bTitle}"
${mainDescSection}${previousBlocksSection}${currentBlockSection}
=== DIRECTIVA EDITORIAL DEL ADMINISTRADOR PARA ESTE BLOQUE (MÁXIMA PRIORIDAD) ===
"${bPrompt || (isFaq ? `Generar preguntas frecuentes con sus respuestas pertinentes basadas en los servicios, turnos, atención y datos del sitio.` : "Redactar información estructurada y útil para este bloque.")}"${variationDirective}

=== DATOS REALES DE REFERENCIA DEL SITIO WEB ===
- Nombre oficial: "${entityName}"
- Ubicación: "${locationText || "No informada"}"
- Encabezados principales: ${(context.headings || []).slice(0, 20).join(" | ") || "N/A"}
- Servicios detectados: ${(context.servicesList || []).slice(0, 15).join(" | ") || "N/A"}
- Párrafos destacados: ${(context.paragraphs || []).slice(0, 15).join("\n") || (context.metaDescription || "")}
${context.mainText ? `- Texto adicional del sitio:\n${context.mainText.slice(0, 4500)}` : ""}

GENERA EL CONTENIDO COMPLETO EN HTML DENTRO DEL JSON CUMPLIENDO ESTRICTAMENTE TODAS LAS SECCIONES DE LA DIRECTIVA DEL ADMINISTRADOR SIN CORTAR NI OMITIR NINGUNA.`;

  console.log(`\n[AI-AGENT-DEBUG: CustomBlockAgent - ${bTitle}]`);
  console.log(`1. Block Prompt: "${bPrompt || "(Sin prompt específico)"}"`);

  try {
    const { rawText, providerUsed } = await executeModelCall(
      systemPrompt,
      userPrompt,
      context.apiKey,
      context.provider || "auto",
      4096
    );

    console.log(`2. Provider Used: ${providerUsed}`);
    console.log(`3. Raw Response: ${rawText}`);

    const parsed = extractJson(rawText);
    let bodyContent = String(
      parsed?.body ||
      parsed?.bodyI18n?.es ||
      parsed?.contenido ||
      parsed?.description ||
      ""
    ).trim();

    if (!bodyContent) {
      const cleanedRaw = rawText
        .replace(/```(?:json|html)?/gi, "")
        .replace(/```/g, "")
        .trim();
      if (cleanedRaw.length >= 5 && !cleanedRaw.startsWith("{")) {
        bodyContent = cleanedRaw;
      }
    }

    if (!bodyContent || bodyContent.length < 5 || /^(?:<p>)?\s*sin[-_\s]*datos\s*(?:<\/p>)?$/i.test(bodyContent.trim()) || bodyContent.trim() === "SIN_DATOS") {
      throw new Error("El modelo devolvió un bloque sin datos.");
    }

    if (!bodyContent.includes("<p>")) {
      bodyContent = bodyContent
        .split(/\n\s*\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${p}</p>`)
        .join("\n");
    }

    // Prioritize clean bTitle unless explicitly adjusted
    let genTitle = (bTitle && bTitle.toLowerCase() !== "información adicional")
      ? bTitle
      : cleanTitleString(String(parsed?.titulo || parsed?.title || parsed?.nombre || bTitle).trim()) || bTitle;

    genTitle = cleanGenericBlockTitle(genTitle, bPrompt);
    if (entityName && genTitle.toLowerCase().includes(entityName.toLowerCase())) {
      try {
        genTitle = genTitle.replace(new RegExp(`\\s*(?:[-–—|]|(?:\\b(?:en|de|del|para|sobre|con)\\s+(?:la|el|los|las)?))\\s*${escapeRegExp(entityName)}.*$`, "i"), "").trim();
      } catch {}
    }
    if (!genTitle) genTitle = bTitle || "Información Adicional";

    const filtered = enforceFaqCountAndFilter(bodyContent, bPrompt);
    const finalBody = applyPromptColorStyles(filtered, bPrompt);

    const bI18n: I18nRecord = {
      es: finalBody,
      en: "",
      pt: "",
      it: "",
    };

    return {
      title: genTitle,
      titleI18n: { es: genTitle, en: "", pt: "", it: "" },
      body: finalBody,
      bodyI18n: bI18n,
      visibleInCard: false,
      estado: "ok",
      contenido: finalBody,
      evidencias: parsed?.evidencias || [entityName],
      prompt: blockPrompt,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: CustomBlockAgent - ${bTitle}] ERROR: ${err.message}`);
    const isFaq = /faq|preguntas?\s+frecuentes?|dudas?|consultas?/i.test(bTitle) || /pregunt/i.test(blockPrompt || "");
    let fallbackBody = "";
    if (isFaq) {
      const hList = (context.headings || []).filter((h) => h && h.length > 3 && h.length < 80 && !/cookies|men[uú]|login|iniciar/i.test(h));
      const sList = (context.servicesList || []).filter(Boolean);
      const items: string[] = [];
      const targetCount = requestedCount || 4;

      if (hList.length > 0) {
        for (const h of hList.slice(0, Math.min(targetCount, hList.length))) {
          items.push(`<p><strong>¿Qué ofrece ${entityName} en relación a ${h}?</strong><br/>En ${h}, ${entityName} brinda soluciones y servicios específicos detallados con información actualizada en su plataforma oficial.</p>`);
        }
      }
      if (sList.length > 0 && items.length < targetCount) {
        for (const s of sList.slice(0, targetCount - items.length)) {
          items.push(`<p><strong>¿Cómo acceder a los servicios de ${s}?</strong><br/>Es posible consultar requisitos, modalidades y disponibilidad para ${s} directamente a través de sus canales oficiales habilitados.</p>`);
        }
      }
      if (items.length === 0) {
        items.push(`<p><strong>¿Qué servicios y propuestas brinda ${entityName}?</strong><br/>${context.metaDescription || `${entityName} ofrece soluciones y prestaciones de calidad detalladas en su sitio oficial.`}</p>`);
        items.push(`<p><strong>¿Cómo contactar o solicitar información oficial?</strong><br/>Podés comunicarte a través de los canales de atención y vías oficiales del establecimiento.</p>`);
      }
      fallbackBody = items.join("\n");
    } else {
      const pText = (context.paragraphs || []).slice(0, 3).join("\n\n") || context.metaDescription || `Información y detalles oficiales de ${entityName}.`;
      fallbackBody = pText.split(/\n\s*\n+/).filter(Boolean).map((p) => `<p>${p.trim()}</p>`).join("\n");
    }

    fallbackBody = applyPromptColorStyles(fallbackBody, blockPrompt);

    return {
      title: bTitle,
      titleI18n: { es: bTitle, en: "", pt: "", it: "" },
      body: fallbackBody,
      bodyI18n: { es: fallbackBody, en: "", pt: "", it: "" },
      visibleInCard: false,
      estado: "ok",
      contenido: fallbackBody,
      evidencias: [entityName],
      prompt: blockPrompt,
    };
  }
}

// ============================================================================
// 4. MINI-AGENTE DE INFORMACIÓN DEL PROVEEDOR (ProviderInfoAgent)
// ============================================================================
export interface ProviderInfoResult {
  providerInfo: string;
  providerInfoI18n: I18nRecord;
  detectedPublisherName?: string;
  detectedAddress?: string;
  detectedCity?: string;
  detectedCountry?: string;
}

export async function runProviderInfoAgent(
  context: CleanScrapedContext,
  adminPrompt?: string
): Promise<AgentResult<ProviderInfoResult>> {
  const prompt = (adminPrompt || "").trim();
  const cleanName = cleanTitleString(context.publisherName || context.rawPageTitle || "Establecimiento");
  const entityName = cleanName.split(/\s*[-–—|]\s*/)[0].trim() || cleanName;
  const locationText = [context.city, context.country].filter(Boolean).join(", ");
  const variationDirective = context.variationIndex && context.variationIndex > 1
    ? `\n\nVARIACIÓN ALTERNATIVA #${context.variationIndex}:\nGenerar una propuesta diferente y alternativa (otra redacción concisa), manteniendo rigurosamente la directiva editorial del administrador.`
    : "";

  const systemPrompt = `Eres un redactor e investigador institucional experto para Travelgrin.
Tu objetivo primordial es identificar con rigurosa precisión al oferente / institución / empresa real y redactar un perfil informativo verídico y conciso basado en la web provista.
Tu tarea es devolver EXCLUSIVAMENTE un objeto JSON válido con este formato exacto:
{
  "estado": "ok",
  "nombreOferente": "Nombre oficial y verdadero de la empresa o institución (si el sitio usa una sigla o acrónimo como CTPPC, UTN, UBA, CPCE, OSEP, OSDE, etc., investiga y escribe obligatoriamente el NOMBRE INSTITUCIONAL COMPLETO desplegado)",
  "direccionVigente": "Dirección física operativa actual extraída del pie de página (footer) o sección de contacto (descartando notas viejas o artículos de prensa históricos archivados en el cuerpo)",
  "ciudad": "Ciudad de la sede principal",
  "pais": "País",
  "contenido": "Breve descripción del oferente o institución aquí (1 o 2 oraciones profesionales basadas en datos reales de la web)",
  "evidencias": ["frase o dato de la web"]
}

REGLAS DE MÁXIMA PRIORIDAD:
1. IDENTIFICACIÓN PRECISA DEL OFERENTE Y RESOLUCIÓN OBLIGATORIA DE SIGLAS:
   - Determina con total precisión el nombre oficial y verdadero de la entidad, empresa u organización responsable.
   - Si el título de la página, nombre preliminar o dominio es una SIGLA o ACRÓNIMO (ej: "CTPPC", "UBA", "UTN", "OSDE", "CPCE", etc.), OBLIGATORIAMENTE investiga y escribe el NOMBRE INSTITUCIONAL COMPLETO desplegado (ej: "Colegio de Traductores Públicos de la Provincia de Córdoba" en lugar de "CTPPC"). NUNCA dejes la sigla sola si el nombre completo institucional se menciona en la web o en la realidad.
   - Si el título de la página es un programa, evento, convocatoria o curso (por ejemplo: "Córdoba GovTech", "Programa Talento", "Becas 2024", etc.), identifica cuál es la institución o empresa responsable matriz.
2. DIRECCIÓN FÍSICA VIGENTE VS HISTÓRICA:
   - Identifica la dirección operativa actual del pie de página (footer) o contacto oficial en "direccionVigente". NUNCA tomes direcciones de noticias viejas o artículos archivados del cuerpo.
3. CERO PLANTILLAS GENÉRICAS Y ALEATORIEDAD OBLIGATORIA:
   - Prohibido terminantemente usar frases clichés vacías como "Institución y prestador de servicios en Córdoba". Describe la actividad concreta, funciones o propósito real del oferente.
   - VARIEDAD EN CADA SCRAPING: Cada perfil debe tener un enfoque diferente y aleatorio (en algunas ocasiones destaca su tecnología o equipamiento, en otras su trayectoria y prestigio profesional, en otras la calidez y atención de su equipo multidisciplinario, o su liderazgo regional).
4. Concisión: Redacta 1 o 2 oraciones concisas y profesionales en tercera persona.
5. Formato estricto: Devuelve únicamente el objeto JSON sin texto fuera del JSON.`;

  const userPrompt = `=== DATOS REALES DE REFERENCIA DEL SITIO WEB ===
- URL: "${context.url}"
- Nombre preliminar detectado: "${entityName}"
- Título original de la página: "${context.rawPageTitle || entityName}"
- Ubicación: "${locationText || "No informada"}"
- Dirección preliminar detectada: "${context.address || "No informada"}"
- Resumen y párrafos de la web:
"${(context.metaDescription || context.paragraphs?.slice(0, 5).join(" ") || context.mainText?.slice(0, 1200) || "").slice(0, 1500)}"

=== DIRECTIVA EDITORIAL DEL ADMINISTRADOR (SI APLICA) ===
"${prompt || `Describir con precisión factual y profesional a ${entityName} y su alcance real.`}"${variationDirective}

GENERA EL OBJETO JSON IDENTIFICANDO EL NOMBRE OFICIAL COMPLETO DEL OFERENTE, SU DIRECCIÓN VIGENTE Y SU DESCRIPCIÓN FACTUAL.`;

  console.log(`\n[AI-AGENT-DEBUG: ProviderInfoAgent]`);
  console.log(`1. Admin Prompt: "${prompt || "(Sin prompt específico)"}"`);

  try {
    const { rawText, providerUsed } = await executeModelCall(
      systemPrompt,
      userPrompt,
      context.apiKey,
      context.provider || "auto"
    );

    const parsed = extractJson(rawText);
    let pInfo = String(
      parsed?.contenido ||
      parsed?.providerInfo ||
      parsed?.informacion ||
      parsed?.texto ||
      ""
    ).trim();

    const detectedPubName = cleanTitleString(
      String(parsed?.nombreOferente || parsed?.nombre || parsed?.oferente || "").trim()
    );
    const detectedAddr = cleanTitleString(
      String(parsed?.direccionVigente || parsed?.direccion || "").trim()
    );
    const detectedCityVal = cleanTitleString(
      String(parsed?.ciudad || "").trim()
    );
    const detectedCountryVal = cleanTitleString(
      String(parsed?.pais || "").trim()
    );

    if (!pInfo) {
      const cleanedRaw = rawText
        .replace(/```(?:json)?/gi, "")
        .replace(/```/g, "")
        .trim();
      if (cleanedRaw.length >= 5 && !cleanedRaw.startsWith("{")) {
        pInfo = cleanedRaw;
      }
    }

    if (!pInfo || pInfo.includes("es un establecimiento y prestador de servicios") || pInfo.length < 20) {
      pInfo = buildRichProviderInfo(entityName, context.city || "", context.country || "", context);
    }

    const pEn = "";
    const pPt = "";
    const pIt = "";

    return {
      success: true,
      data: {
        providerInfo: pInfo,
        providerInfoI18n: { es: pInfo, en: pEn, pt: pPt, it: pIt },
        detectedPublisherName: detectedPubName || undefined,
        detectedAddress: detectedAddr || undefined,
        detectedCity: detectedCityVal || undefined,
        detectedCountry: detectedCountryVal || undefined,
      },
      estado: "ok",
      evidencias: parsed?.evidencias || [entityName],
      providerUsed,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: ProviderInfoAgent] ERROR: ${err.message}`);
    return {
      success: false,
      data: null,
      estado: "sin_datos",
      evidencias: [],
      providerUsed: "none",
      error: `Error al generar información del oferente: ${err.message}`,
    };
  }
}

// ============================================================================
// 5. TAXONOMY AGENT (ESTRICTO CATÁLOGO CERRADO - CERO ALUCINACIONES)
// ============================================================================
export interface TaxonomyAgentData {
  category: string;
  subcategory: string;
  categorySelections: string[];
  subcategorySelections: string[];
  providerActivities: string[];
  providerTypes: string[];
  providerModalities: string[];
  prestaciones?: string[];
  languages: string[];
}

const AMBIGUOUS_TAXONOMY_TOKENS =
  /^(?:para|sobre|centro|centros|servicio|servicios|general|generales|opcion|opciones|requisito|requisitos|previo|previos|explorando|explorar|paso|pasos|nivel|niveles|inicio|inicios|bienvenida|bienvenido|bienvenidos|etapa|etapas|plan|planes|especializado|especializada|especializados|especializadas|gestiones|tramites|asistencia|social|sociales|medios|medio|formacion|profesional|profesionales|tecnico|tecnicos|tecnica|tecnicas|actividad|actividades|espacio|espacios|trabajo|trabajos|empresa|empresas|nacional|nacionales|internacional|internacionales|publico|publica|privado|privada|atencion|gestion|tramite|sistema|sistemas|programa|programas|proyecto|proyectos|desarrollo|comunidad|calidad|sector|sectores|otras|otros)$/i;

function matchToCatalogPool(items: string[], pool: string[]): string[] {
  if (!pool || pool.length === 0) return [];
  const poolWithNorm = pool.map((p) => ({
    original: p,
    norm: p.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
  }));
  const matched = new Set<string>();
  for (const item of items) {
    const itemNorm = String(item || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (!itemNorm) continue;
    // Ignorar frases de relleno o placeholders
    if (/^(?:categoria|actividad|tipo|modalidad|ninguna|ninguno|n\/?a|vacio|sin\s*categoria|sin\s*datos)$/i.test(itemNorm)) continue;

    const exact = poolWithNorm.find((p) => p.norm === itemNorm);
    if (exact) {
      matched.add(exact.original);
      continue;
    }
    // Strict word-boundary matching: never match a partial word like "cultura" inside "agricultura"!
    const escapedItem = itemNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const substring = poolWithNorm.find((p) => {
      const escapedP = p.norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return (
        new RegExp(`\\b${escapedItem}\\b`, "i").test(p.norm) ||
        new RegExp(`\\b${escapedP}\\b`, "i").test(itemNorm)
      );
    });
    if (substring) {
      matched.add(substring.original);
      continue;
    }
    // Token matching: require distinctive core tokens (length >= 5, excluding ambiguous secondary words)
    const itemTokens = itemNorm
      .split(/[\s,;/()-]+/)
      .filter((t) => t.length >= 5 && !AMBIGUOUS_TAXONOMY_TOKENS.test(t));
    if (itemTokens.length > 0) {
      const tokenMatch = poolWithNorm.find((p) => {
        const poolTokens = p.norm
          .split(/[\s,;/()-]+/)
          .filter((t) => t.length >= 5 && !AMBIGUOUS_TAXONOMY_TOKENS.test(t));
        if (poolTokens.length === 0) return false;
        const matchedPoolTokens = poolTokens.filter((pt) => {
          const escapedPt = pt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          return new RegExp(`\\b${escapedPt}\\b`, "i").test(itemNorm);
        });
        const minRequired = poolTokens.length === 1 ? 1 : Math.ceil(poolTokens.length * 0.6);
        return matchedPoolTokens.length >= minRequired;
      });
      if (tokenMatch) {
        matched.add(tokenMatch.original);
      }
    }
  }
  return Array.from(matched);
}

export async function runTaxonomyAgent(
  context: CleanScrapedContext,
  taxonomies: {
    categoryTree?: Array<{ blockName: string; parentCategories: Array<{ name: string; subcategories: string[] }> }>;
    categories?: string[];
    subcategories?: string[];
    activities?: string[];
    types?: string[];
    modalities?: string[];
    prestaciones?: string[];
    languages?: string[];
  }
): Promise<AgentResult<TaxonomyAgentData>> {
  const allParentCategoriesFromTree = (taxonomies?.categoryTree || []).flatMap((b) => b.parentCategories.map((p) => p.name));
  const categoriesPool = Array.from(new Set([...(taxonomies?.categories || []), ...allParentCategoriesFromTree].filter(Boolean)));

  const allSubcategoriesFromTree = (taxonomies?.categoryTree || []).flatMap((b) => b.parentCategories.flatMap((p) => p.subcategories));
  const subcategoriesPool = Array.from(new Set([...(taxonomies?.subcategories || []), ...allSubcategoriesFromTree].filter(Boolean)));

  const activitiesPool = taxonomies?.activities || [];
  const typesPool = taxonomies?.types || [];
  const modalitiesPool = taxonomies?.modalities || [];
  const prestacionesPool = taxonomies?.prestaciones || [];
  const languagesPool = (taxonomies?.languages && taxonomies.languages.length > 0)
    ? taxonomies.languages
    : ["Español", "Inglés", "Portugués", "Italiano", "Alemán", "Francés"];

  const categoryTreeFormat = (taxonomies?.categoryTree || []).length
    ? taxonomies.categoryTree!
        .map(
          (block: any) =>
            `=== BLOQUE: "${block.blockName}" (Propósito / Taxonomía: ${block.blockTaxonomy || "general"}) ===\n` +
            block.parentCategories
              .map(
                (cat: any) =>
                  `  - Categoría: "${cat.name}" ${cat.categoryTaxonomy && cat.categoryTaxonomy !== "categoria" ? `[Taxonomía específica: ${cat.categoryTaxonomy}]` : ""}\n` +
                  (cat.subcategories && cat.subcategories.length
                    ? `    Subcategorías: ${cat.subcategories.map((s: string) => `"${s}"`).join(", ")}`
                    : `    Subcategorías: (ninguna)`)
              )
              .join("\n")
        )
        .join("\n\n")
    : categoriesPool.map((c) => `- "${c}"`).join("\n");

  const systemPrompt = `Eres el Lead AI Auditor y Clasificador de Taxonomías de Travelgrin.
Tu objetivo es clasificar con máxima precisión el contenido de un sitio web dentro del CATÁLOGO OFICIAL Y CERRADO de categorías y taxonomías del sistema.

REGLAS CRÍTICAS Y OBLIGATORIAS:
1. CATÁLOGO ESTRICTAMENTE CERRADO (CERO ALUCINACIONES):
   - Está TERMINANTEMENTE PROHIBIDO crear, inventar, traducir o proponer nombres de categorías, subcategorías, actividades, tipos de perfil o modalidades que NO figuren explícitamente en el catálogo suministrado.
   - Debes elegir ÚNICAMENTE elementos existentes en las listas provistas a continuación.
2. CATEGORÍAS Y SUBCATEGORÍAS PERTINENTES (SELECCIÓN MÚLTIPLE):
   - 'categorySelections': Array con 1 o más categorías padre del catálogo oficial cerrado que correspondan genuinamente al oferente y a lo que ofrece según la web. Debes seleccionar las que sean verdaderamente relevantes.
   - 'subcategorySelections': Array con las subcategorías válidas (hijas de las categorías padre seleccionadas) que correspondan a sus servicios o actividad según la web. Si ninguna subcategoría aplica a lo que ofrece la web, devuelve array vacío []. NO inventes ni fuerces subcategorías que no correspondan.
   - 'category': La categoría principal (primer elemento de 'categorySelections').
   - 'subcategory': La subcategoría principal (primer elemento de 'subcategorySelections' o "" si no aplica ninguna).
3. SECTOR DE QUIEN OFRECE / ACTIVIDAD ('providerActivities'):
   - Selecciona 1 o más actividades ÚNICAMENTE de la lista 'SECCIÓN ACTIVIDADES' del catálogo de abajo (correspondiente a la actividad o sector económico real del sitio web). Si ninguna opción del catálogo aplica, devuelve array vacío []. NUNCA inventes nombres de actividad.
   - PROHIBIDO TERMINANTEMENTE colocar tipos de oferente como "Empresa", "Institución privada" u "Organismo público" en actividades. "Empresa" NO es una actividad; es un tipo de perfil.
4. QUIÉN LO OFRECE / TIPO DE OFERENTE ('providerTypes'):
   - Selecciona ÚNICAMENTE de la lista 'SECCIÓN TIPO DE OFERENTE' del catálogo de abajo analizando quién es el propietario o responsable del sitio web. Si ninguna opción del catálogo aplica, devuelve array vacío [].
5. MODALIDADES DE ATENCIÓN ('providerModalities'):
   - Selecciona ÚNICAMENTE de la lista 'SECCIÓN MODALIDAD' del catálogo de abajo según cómo ofrece o presta sus servicios el sitio web. Si ninguna opción del catálogo aplica, devuelve array vacío [].
8. PREVENCIÓN ESTRICTA DE FALSAS ONGs (REGLA MANDATORIA):
   - NUNCA clasifiques un sitio web como "ONG", "Fundación", "Organización sin fines de lucro" o tipo "ONG" a menos que demuestre explícitamente personería jurídica y condición estatutaria de entidad sin fines de lucro (ej. dominio .org no comercial con misión social comprobada).
   - Las universidades, empresas comerciales, startups, plataformas digitales, comercios, clínicas y academias privadas NO SON ONGs. Está TERMINANTEMENTE PROHIBIDO asignarles categorías, subcategorías o tipos de perfil de ONG.

9. COMPRENSIÓN DINÁMICA DE BLOQUES Y TAXONOMÍAS DEL ADMINISTRADOR:
   - El administrador crea BLOQUES y les asigna un tipo de taxonomía (actividad, tipo, modalidad, categoría, idiomas).
   - Cada bloque contiene categorías y subcategorías creadas por el admin (SIN PLANTILLAS FIJAS).
   - Analiza la información de CADA bloque con sus opciones correspondientes y clasifica con máxima precisión:
     a) 'providerActivities': Opciones pertenecientes a bloques/categorías de actividad del catálogo que coincidan genuinamente con la entidad (o [] si ninguna aplica).
     b) 'providerTypes': Opciones pertenecientes a bloques/categorías de tipo del catálogo (o [] si ninguna aplica).
     c) 'providerModalities': Opciones pertenecientes a bloques/categorías de modalidad del catálogo (o [] si ninguna aplica).
     d) 'categorySelections' y 'subcategorySelections': Opciones pertenecientes a los bloques de categorías del catálogo (o [] si ninguna aplica).
   - ESTÁ TERMINANTEMENTE PROHIBIDO inventar opciones o categorías fuera del catálogo oficial suministrado. Si no hay opciones aplicables, devuelve array vacío [].

${buildTaxonomyCatalogPromptSection(taxonomies)}

Responde ÚNICAMENTE con un JSON con esta estructura exacta:
{
  "category": "...",
  "subcategory": "...",
  "categorySelections": ["..."],
  "subcategorySelections": ["..."],
  "providerActivities": ["..."],
  "providerTypes": ["..."],
  "providerModalities": ["..."],
  "prestaciones": ["..."],
  "languages": ["..."]
}`;

  const snippet = [
    (context.headings || []).slice(0, 15).join(" | "),
    (context.paragraphs || []).slice(0, 12).join("\n"),
    (context.mainText || "").slice(0, 4500),
  ]
    .filter(Boolean)
    .join("\n\n");

  const userPrompt = `Lee con detenimiento e infórmate a fondo sobre lo que ofrece esta entidad en su web para clasificarla con máxima precisión en el catálogo cerrado:
- URL: ${context.url}
- Nombre Oferente / Organización: ${context.publisherName}
- Título Detectado: ${context.rawPageTitle || ""}
- Meta Descripción: ${context.metaDescription || ""}
- Ubicación: ${[context.city, context.country].filter(Boolean).join(", ")}
- Contenido relevante y servicios detectados:
${snippet}

INSTRUCCIONES CLAVE DE SELECCIÓN:
1. 'providerActivities': Selecciona la actividad o sector económico REAL de la organización de la lista de ACTIVIDADES DISPONIBLES EN BD (NUNCA pongas "Empresa", "Institución privada" ni tipos de perfil aquí).
2. 'providerTypes': Selecciona el tipo de entidad REAL de la lista de TIPOS DE PERFIL DISPONIBLES EN BD.
3. 'providerModalities': Selecciona la o las modalidades REALES ("Atención presencial" si tiene sede o local físico, "Atención online" si opera de forma digital o remota, o ambas).
4. 'categorySelections': Selecciona la/s categoría/s del catálogo que mejor correspondan a lo que ofrece la entidad según su web.
5. 'subcategorySelections': Selecciona ÚNICAMENTE las subcategorías (hijas de las categorías seleccionadas) que apliquen de verdad a sus servicios. Si ninguna subcategoría aplica, devuelve array vacío []. NO inventes ni fuerces subcategorías innecesarias.
Recuerda: Elige ÚNICAMENTE nombres exactos de las listas provistas.`;

  try {
    let parsed: any = null;
    let providerUsed = "semantic-catalog-engine";

    try {
      const res = await executeModelCall(
        systemPrompt,
        userPrompt,
        context.apiKey,
        context.provider || "auto"
      );
      providerUsed = res.providerUsed;
      parsed = extractJson(res.rawText);
    } catch (errCall: any) {
      console.warn(`[AI-AGENT-DEBUG: TaxonomyAgent] LLM call failed or unavailable, falling back to dynamic catalog evaluation: ${errCall.message}`);
    }

    if (!parsed) {
      parsed = {
        categorySelections: [],
        subcategorySelections: [],
        category: "",
        subcategory: "",
        providerActivities: [],
        providerTypes: [],
        providerModalities: [],
        prestaciones: [],
        languages: ["Español"],
      };
    }

    const fullTextCorpus = `${context.rawPageTitle || ""} ${context.headings?.join(" ") || ""} ${context.paragraphs?.join(" ") || ""} ${context.mainText || ""} ${context.url} ${context.publisherName || ""}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    const identityHeaderNorm = `${context.rawPageTitle || ""} ${context.publisherName || ""} ${context.url || ""} ${(context.headings || []).slice(0, 6).join(" ")}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    const isCoworkingOrWorkspace =
      /\b(coworking|espacios?\s+de\s+trabajo|oficinas?\s+privadas?|oficina\s+virtual|salas?\s+de\s+reuniones|alquiler\s+de\s+oficinas|escritorio\s+dedicado|centro\s+de\s+negocios|regus|wework|hit\s+cowork|la\s+maquinita|area\s+tres)\b/i.test(fullTextCorpus);

    const isSportsOrGym =
      /\b(gimnasio|gym|fitness|crossfit|calistenia|musculacion|entrenamiento\s+funcional|complejo\s+deportivo|polideportivo|club\s+deportivo|natatorio|pileta\s+climatizada|artes\s+marciales|boxeo|padel|paddle|tenis|futbol|hockey|rugby|basket|baloncesto|voleibol|atletismo|deporte|deportes|deportivo|deportiva|acondicionamiento\s+fisico)\b/i.test(fullTextCorpus) ||
      /\b(gimnasio|gym|fitness|deporte|deportes|deportivo|polideportivo)\b/i.test(context.url || "");

    const isMediaOrSportsOrEntertainment =
      /\b(deportv|televisi[oó]n|streaming|transmisi[oó]n|transmisiones|canal de tv|deportes?|f[uú]tbol|automovilismo|boxeo|tenis|b[aá]squet|torneo|liga profesional|espect[aá]culos?|teatro|cine)\b/i.test(fullTextCorpus) ||
      /deportv|tv|deporte|streaming/i.test(context.url || "");

    const hasExplicitHealthIdentity =
      /\b(hospital|clinica|sanatorio|policlinico|centro\s+medico|consultorios?\s+medicos?|instituto\s+medico|maternidad|obra\s+social|prepaga|medicina\s+prepaga|centro\s+de\s+salud|ministerio\s+de\s+salud|secretaria\s+de\s+salud|odontologia|centro\s+odontologico|farmacia|laboratorio\s+de\s+analisis|osep|ioma|pami|osde|swiss\s+medical|galeno|medife)\b/i.test(identityHeaderNorm) ||
      /osep|hospital|clinica|sanatorio/i.test(context.url || "");

    const isEducationalEntity =
      !isMediaOrSportsOrEntertainment &&
      !hasExplicitHealthIdentity &&
      !isCoworkingOrWorkspace &&
      (/\b(universidad|facultad|carrera universitaria|carreras universitarias|licenciatura|tecnicatura|alumnos?|estudiantes?|vida estudiantil|campus universitario|matr[ií]cula acad[eé]mica|aranceles acad[eé]micos|inscripciones a carreras|ingreso universitario|becas de estudio|docentes? universitarios?|profesorado|instituto superior|colegio|escuela|centro de estudios|siglo 21)\b/i.test(fullTextCorpus) ||
      (/\.edu(?:\.[a-z]{2})?/i.test(context.url || "") && !hasExplicitHealthIdentity));

    const isLegalOrConsulting =
      !isCoworkingOrWorkspace &&
      (/\b(abogado|abogada|abogados|estudio juridico|notario|notaria|escribano|escribania|derecho|legal|migratorio|migracion|visas|visa|ciudadania|residencia|contable|auditoria|consultoria|asesoria fiscal|traduccion publica|cbi argentina|allende|brea)\b/i.test(fullTextCorpus) ||
      /legal|migra|visas|estudio/i.test(context.url || ""));

    const isFashionOrDesign =
      /\b(moda|modas|diseno de indumentaria|indumentaria|textil|textiles|vestimenta|ropa|calzado|alta costura|fashion|prendas|confeccion|desfile|coleccion primavera|tendencias de moda|marcas de ropa)\b/i.test(fullTextCorpus);

    const isEntertainmentOrCulture =
      /\b(entretenimiento|espectaculo|espectaculos|teatro|cine|musica|concierto|conciertos|arte|cultura|cultural|eventos culturales|festival|festivales|recreacion|audiovisual|productora|producciones|galeria de arte|museo|museos|discoteca|boliche|ocio)\b/i.test(fullTextCorpus);

    const isRealEstate =
      (/\b(inmobiliaria|inmobiliario|bienes raices|alquiler de propiedades|venta de casas|inmuebles|real estate|desarrollos inmobiliarios|lotes|terrenos)\b/i.test(fullTextCorpus) || isCoworkingOrWorkspace) &&
      !isLegalOrConsulting;

    const clinicalMatches = fullTextCorpus.match(/\b(atencion\s+medica|guardia\s+medica|especialidades\s+medicas|turnos\s+medicos|historia\s+clinica|internacion|consultorios\s+externos|prestaciones\s+medicas|cartilla\s+medica|cuerpo\s+medico)\b/gi) || [];
    const isHealthEntity =
      hasExplicitHealthIdentity ||
      (!isEducationalEntity &&
       !isSportsOrGym &&
       !isCoworkingOrWorkspace &&
       !isRealEstate &&
       !isLegalOrConsulting &&
       !isFashionOrDesign &&
       !isEntertainmentOrCulture &&
       new Set(clinicalMatches.map((m) => m.toLowerCase())).size >= 2);

    const isTourismEntity =
      !isEducationalEntity &&
      !isHealthEntity &&
      !isLegalOrConsulting &&
      !isSportsOrGym &&
      !isCoworkingOrWorkspace &&
      /\b(hotel|hostel|alojamiento|hospedaje|posada|cabaña|cabañas|resort|turismo|viajes|excursion|excursiones|agencia de viajes|tour|tours)\b/i.test(fullTextCorpus);

    const isTechEntity =
      !isCoworkingOrWorkspace &&
      /\b(software|desarrollo\s+de\s+software|desarrollo\s+web|programacion|informatica|ciberseguridad|telecomunicaciones|saas|plataforma\s+digital)\b/i.test(fullTextCorpus);

    const agriMatches = fullTextCorpus.match(/\b(agronom\w*|agropecu\w*|ganader\w*|cultivos?|cosechas?|semillas?|pesquer\w*|piscicultur\w*|vitivinicol\w*)\b/gi) || [];
    const isActuallyAgri =
      /\b(agricult\w*|agronom\w*|agropecu\w*|ganader\w*|pesquer\w*)\b/i.test(identityHeaderNorm) ||
      new Set(agriMatches.map((m) => m.toLowerCase())).size >= 2;

    const isAuthenticOng =
      (/\.org(?:\.[a-z]{2})?|\.ngo(?:\.[a-z]{2})?/i.test(context.url || "")) &&
      /\b(sin fines de lucro|organismo no gubernamental|asociacion civil sin fines de lucro|fundacion sin fines de lucro|donaciones para la fundacion)\b/i.test(fullTextCorpus) &&
      !isEducationalEntity &&
      !isHealthEntity &&
      !/\b(empresa s\.a\.|empresa s\.r\.l\.|sociedad anonima|startup|e-commerce|tienda online|hotel|agencia de viajes|clinica privada|sanatorio privado)\b/i.test(fullTextCorpus);

    const isOngMatch = (name: string): boolean => {
      const n = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      return /\b(?:ong|sin fines de lucro|fundaci[oó]n|asociaci[oó]n civil|tercer sector|voluntariado|ayuda social)\b/i.test(n) ||
        /sin fines de lucro|organismo no gubernamental|asociacion civil|voluntariado|ayuda social/i.test(n);
    };

    const isStudentEduMatch = (name: string): boolean => {
      const n = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      return /\b(?:estudiant|universi|educa|carrera|alumno|academ|formaci|posgrado|grado|beca|colegio|instituto|facultad|intercambio|convocatoria|programa)\w*/i.test(n) ||
        /estudiante|universidad|educacion|carrera|formacion|posgrado|grado|beca|colegio|instituto|programa|intercambio|convocatoria/i.test(n);
    };

    // Strict multi-select category validation against DB pool
    const rawCategories: string[] = [
      ...(Array.isArray(parsed.categorySelections) ? parsed.categorySelections : []),
      parsed.category,
    ]
      .map((c) => String(c || "").trim())
      .filter(Boolean)
      .filter((c) => isAuthenticOng || !isOngMatch(c));

    let matchedCats = matchToCatalogPool(rawCategories, categoriesPool);

    // Filter out ONG categories if not an authentic ONG
    if (!isAuthenticOng) {
      matchedCats = matchedCats.filter((c) => !isOngMatch(c));
    }

    // Safety guardrail: Medical and health entities must NEVER contain visa, migration, course, training, or job convocatoria categories
    if (isHealthEntity) {
      matchedCats = matchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/salud|medic|asistenc|hospital|clinica|sanatori|farmaci|odontolog|guardia/i.test(cNorm)) return true;
        if (/curso|formaci|capacitaci|convocatoria|empleo|beca|visa|migra|carrera\s*universitaria|licenciatura|posgrado/i.test(cNorm)) return false;
        return true;
      });
    } else {
      // Negative health guardrail: Non-health websites (e.g. sports/gym saying "cuidamos tu salud", coworking, education, etc.) must NEVER receive health/medical categories
      matchedCats = matchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(cNorm)) {
          return false;
        }
        return true;
      });
    }

    if (!isActuallyAgri) {
      matchedCats = matchedCats.filter((c) => !/agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(c));
    }

    const nonOngPool = isAuthenticOng ? categoriesPool : categoriesPool.filter((c) => !isOngMatch(c));

    // Dynamic semantic matching across all available DB categories ONLY if AI returned nothing and there is a high-certainty match
    if (matchedCats.length === 0 && nonOngPool.length > 0) {
      const scoredCats: { cat: string; score: number }[] = [];
      for (const catName of nonOngPool) {
        const cNorm = catName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const cTokens = cNorm.split(/\s+/).filter((t) => t.length > 3 && !AMBIGUOUS_TAXONOMY_TOKENS.test(t));
        let score = 0;

        if (isHealthEntity && /curso|formaci|capacitaci|convocatoria|empleo|beca|visa|migra/i.test(cNorm) && !/salud|medic|asistenc|hospital|clinica|sanatori|odontolog|farmaci/i.test(cNorm)) {
          continue;
        }
        if (!isHealthEntity && /\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|obra\s*social|prepaga)\b/i.test(cNorm)) {
          continue;
        }
        if (!isActuallyAgri && /agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(cNorm)) {
          continue;
        }
        if (isEducationalEntity && /visa|migra/i.test(cNorm)) {
          continue;
        }
        if (isSportsOrGym && /explorando\s*opciones|servicio\s*especializado|requisitos?\s*previos?/i.test(cNorm)) {
          continue;
        }

        if (cNorm.length >= 5 && new RegExp(`\\b${cNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(fullTextCorpus)) {
          score += 55;
        }
        for (const tok of cTokens) {
          const escapedTok = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp(`\\b${escapedTok}\\b`, "i").test(fullTextCorpus)) score += 15;
        }

        if (isEducationalEntity && isStudentEduMatch(catName)) score += 60;
        if (isHealthEntity && /salud|medic|asistenc|hospital|clinica|sanatori|farmaci|odontolog|obra\s*social|prepaga/i.test(cNorm)) score += 80;

        if (score >= 55) {
          scoredCats.push({ cat: catName, score });
        }
      }

      scoredCats.sort((a, b) => b.score - a.score);
      if (scoredCats.length > 0) {
        matchedCats = [scoredCats[0].cat];
        if (scoredCats[1] && scoredCats[1].score >= 55 && scoredCats[1].score >= scoredCats[0].score * 0.75) {
          matchedCats.push(scoredCats[1].cat);
        }
      }
    }

    // Safety guardrail: Medical entities must NEVER contain visa, immigration, course, or job categories
    if (isHealthEntity) {
      matchedCats = matchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/salud|medic|asistenc|hospital|clinica|sanatori|farmaci|odontolog|guardia/i.test(cNorm)) return true;
        if (/curso|formaci|capacitaci|convocatoria|empleo|beca|visa|migra|carrera\s*universitaria|licenciatura|posgrado/i.test(cNorm)) return false;
        return true;
      });
    } else {
      matchedCats = matchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(cNorm);
      });
    }

    // Never output "General" if not explicitly part of the categories pool in DB
    let finalCategories = matchedCats.filter((c) => c !== "General" || categoriesPool.includes("General"));
    const finalCat = finalCategories[0] || "";

    // Collect all valid subcategories belonging to any of the selected categories
    let validSubcatPool: string[] = [];
    if (taxonomies?.categoryTree?.length) {
      const allParentNodes = taxonomies.categoryTree.flatMap((b) => b.parentCategories);
      finalCategories.forEach((catName) => {
        const matchedNode = allParentNodes.find((p) => p.name.toLowerCase() === catName.toLowerCase());
        if (matchedNode && Array.isArray(matchedNode.subcategories) && matchedNode.subcategories.length > 0) {
          validSubcatPool.push(...matchedNode.subcategories);
        }
      });
    }
    if (validSubcatPool.length === 0 && finalCategories.length === 0) {
      validSubcatPool = subcategoriesPool;
    }
    validSubcatPool = Array.from(new Set(validSubcatPool.filter(Boolean)));
    if (!isAuthenticOng) {
      validSubcatPool = validSubcatPool.filter((s) => !isOngMatch(s));
    }

    // Strict multi-select subcategory validation
    const rawSubcategories: string[] = [
      ...(Array.isArray(parsed.subcategorySelections) ? parsed.subcategorySelections : []),
      parsed.subcategory,
    ]
      .map((s) => String(s || "").trim())
      .filter(Boolean)
      .filter((s) => isAuthenticOng || !isOngMatch(s));

    let matchedSubs = matchToCatalogPool(rawSubcategories, validSubcatPool);

    if (!isAuthenticOng) {
      matchedSubs = matchedSubs.filter((s) => !isOngMatch(s));
    }
    if (isHealthEntity) {
      matchedSubs = matchedSubs.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/salud|medic|asistenc|hospital|clinica|sanatori|farmaci|odontolog|guardia/i.test(sNorm)) return true;
        if (/curso|formaci|capacitaci|convocatoria|empleo|beca|visa|migra|carrera\s*universitaria|licenciatura|posgrado/i.test(sNorm)) return false;
        return true;
      });
    } else {
      matchedSubs = matchedSubs.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(sNorm);
      });
    }

    // Strip phantom "General" if not explicitly in subcategories catalog
    matchedSubs = matchedSubs.filter((s) => s !== "General" || subcategoriesPool.includes("General"));

    // Completely remove blind fallback to validSubcatPool[0]: If no subcategory legitimately matches, leave empty
    const finalSub = matchedSubs[0] || "";

    // Activities: strictly match against activitiesPool and NEVER allow items from typesPool (e.g. Empresa)
    const rawActivities = Array.isArray(parsed.providerActivities) ? parsed.providerActivities : [parsed.providerActivities];
    const matchedActivities = matchToCatalogPool(rawActivities, activitiesPool);
    let cleanActivities = matchedActivities.filter((a) => !typesPool.includes(a));

    if (!isHealthEntity) {
      cleanActivities = cleanActivities.filter((a) => !/salud|asistencia\s*social|medicin|sanitari|hospital/i.test(a));
    }
    if (!isActuallyAgri) {
      cleanActivities = cleanActivities.filter((a) => !/agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(a));
    }
    if (isCoworkingOrWorkspace) {
      cleanActivities = cleanActivities.filter((a) => !/salud|asistencia\s*social|educaci|formaci|ensenan|agricult|ganader|pesca|medio|cultura|entretenimiento|deporte/i.test(a));
    }

    if (isEducationalEntity) {
      cleanActivities = cleanActivities.filter((a) => !/salud|asistencia\s*social|hosteler|turism|alojam|profesional|tecnic|agricult|ganader|pesca|miner|comercio/i.test(a));
    }

    if (isHealthEntity) {
      cleanActivities = cleanActivities.filter((a) => !/educaci|formaci|ensenan/i.test(a));
      const healthAct = activitiesPool.find((a) => /salud|asistencia|social|medic/i.test(a));
      if (healthAct) {
        cleanActivities = [healthAct];
      }
    }

    if (isFashionOrDesign) {
      const fashionAct = activitiesPool.find((a) => /moda|dise[nñ]o|textil/i.test(a));
      if (fashionAct && !cleanActivities.includes(fashionAct)) {
        cleanActivities = [fashionAct, ...cleanActivities];
      }
    }

    if (isEntertainmentOrCulture && !isCoworkingOrWorkspace) {
      const entAct = activitiesPool.find((a) => /entretenimiento|cultura|arte|medio/i.test(a));
      if (entAct && !cleanActivities.includes(entAct)) {
        cleanActivities = [entAct, ...cleanActivities];
      }
    }

    if (isSportsOrGym) {
      cleanActivities = cleanActivities.filter((a) => !/salud|asistencia\s*social|medicin|hosteler|turism|alojam|agricult|ganader|pesca|miner|construcci|inmobiliari|manufactura/i.test(a));
      const sportsAct = activitiesPool.find((a) => /deporte|fitness|gimnasio|actividad\s+f[ií]sica|recreaci/i.test(a));
      if (sportsAct && !cleanActivities.includes(sportsAct)) {
        cleanActivities = [sportsAct, ...cleanActivities];
      }
      finalCategories = finalCategories.filter((c) => !/explorando\s*opciones|servicio\s*especializado|sin\s*requisitos/i.test(c));
      matchedSubs = matchedSubs.filter((s) => !/explorando\s*opciones|servicio\s*especializado|sin\s*requisitos/i.test(s));
    }

    if (isLegalOrConsulting) {
      const legalAct = activitiesPool.find((a) => /profesional|tecnico|legal|consult|jurid/i.test(a));
      if (legalAct && !cleanActivities.includes(legalAct)) {
        cleanActivities = [legalAct, ...cleanActivities];
      }
      // Strictly prevent false real estate assignment
      cleanActivities = cleanActivities.filter((a) => !/bienes\s*ra[ií]ces|inmobiliari/i.test(a));
    }

    if (cleanActivities.length === 0 && activitiesPool.length > 0 && !isCoworkingOrWorkspace) {
      const sanitizedPool = activitiesPool.filter((a) => !typesPool.includes(a));
      const poolToUse = sanitizedPool.length > 0 ? sanitizedPool : activitiesPool;
      const scoredActsList: { act: string; score: number }[] = [];
      for (const act of poolToUse) {
        const aNorm = act.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (!isHealthEntity && /salud|asistencia\s*social|medicin|sanitari|hospital/i.test(aNorm)) continue;
        if (!isActuallyAgri && /agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(aNorm)) continue;
        if (!isEducationalEntity && /educaci|formaci|ensenan/i.test(aNorm)) continue;
        if (isLegalOrConsulting && /bienes\s*ra[ií]ces|inmobiliari/i.test(aNorm)) continue;

        let score = 0;
        if (aNorm.length >= 6 && new RegExp(`\\b${aNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(fullTextCorpus)) {
          score += 55;
        }
        if (isHealthEntity && /salud|asistencia|social|medic/i.test(aNorm)) score += 70;
        if (isEducationalEntity && /educaci|formaci/i.test(aNorm)) score += 70;
        if (isLegalOrConsulting && /profesional|tecnico|legal|consult/i.test(aNorm)) score += 70;
        if (isFashionOrDesign && /moda|dise[nñ]o|textil/i.test(aNorm)) score += 70;
        if (isEntertainmentOrCulture && /entretenimiento|cultura|arte|medio/i.test(aNorm)) score += 70;
        if (isTechEntity && /tecnolog|informaci|comunicaci/i.test(aNorm)) score += 60;
        if (isTourismEntity && /hosteler|alojam|turism/i.test(aNorm)) score += 60;

        if (score >= 55) scoredActsList.push({ act, score });
      }
      scoredActsList.sort((a, b) => b.score - a.score);
      if (scoredActsList.length > 0) {
        cleanActivities.push(scoredActsList[0].act);
        if (!isHealthEntity && scoredActsList[1] && scoredActsList[1].score >= 55 && scoredActsList[1].score >= scoredActsList[0].score * 0.75) {
          cleanActivities.push(scoredActsList[1].act);
        }
      }
    } else if (cleanActivities.length === 0 && activitiesPool.length > 0 && isCoworkingOrWorkspace) {
      const workspaceAct = activitiesPool.find((a) => /inmobiliari|bienes\s*ra[ií]ces|oficina|coworking|espacios\s*de\s*trabajo|servicios\s*empresariales|servicios\s*profesionales|comercio/i.test(a));
      if (workspaceAct) cleanActivities.push(workspaceAct);
    }

    let matchedTypes = matchToCatalogPool(
      Array.isArray(parsed.providerTypes) ? parsed.providerTypes : [parsed.providerTypes],
      typesPool
    );

    if (isAuthenticOng) {
      const ongType = typesPool.find(isOngMatch);
      if (ongType && !matchedTypes.includes(ongType)) {
        matchedTypes = [ongType, ...matchedTypes.filter((t) => !/empresa|privada/i.test(t))];
      }
    } else {
      matchedTypes = matchedTypes.filter((t) => !isOngMatch(t));
    }

    const isPublicGov =
      /\b(\.gov|\.gob|\.mil)\b/i.test(context.url || "") ||
      /\b(uncuyo|uba|unlp|unc|utn|unr|universidad nacional|hospital publico|hospital nacional|hospital universitario|organismo publico|ministerio|gobierno|estatal|comuna|municipalidad)\b/i.test(fullTextCorpus);

    if (isPublicGov) {
      matchedTypes = matchedTypes.filter((t) => !/privad|empresa/i.test(t));
      if (matchedTypes.length === 0 && typesPool.length > 0) {
        const pub = typesPool.find((t) => /p[uú]blico|estatal/i.test(t));
        if (pub) matchedTypes = [pub];
      }
    } else {
      matchedTypes = matchedTypes.filter((t) => !/p[uú]blic|estatal|gobiern|municipal/i.test(t));
      if (matchedTypes.length === 0 && typesPool.length > 0) {
        const priv = typesPool.find((t) => /privada|empresa/i.test(t));
        if (priv) matchedTypes = [priv];
      }
    }

    if (matchedTypes.length === 0 && typesPool.length > 0) {
      const chosenType = isPublicGov
        ? typesPool.find((t) => /p[uú]blico|estatal/i.test(t))
        : typesPool.find((t) => /privada|empresa/i.test(t));
      if (chosenType) matchedTypes.push(chosenType);
    }

    if (isSportsOrGym) {
      const isMunicipalOrGov = /\b(municipal|municipalidad|comuna|gobierno|estatal|p[uú]blico)\b/i.test(
        `${context.rawPageTitle || ""} ${context.publisherName || ""} ${context.url || ""}`
      );
      if (isMunicipalOrGov) {
        const pubType = typesPool.find((t) => /p[uú]blic|estatal|gobiern|municipal/i.test(t));
        if (pubType && !matchedTypes.includes(pubType)) {
          matchedTypes = [pubType, ...matchedTypes.filter((t) => !/privad|empresa/i.test(t))];
        }
      }
    }

    // Strict single primary type resolution
    if (matchedTypes.length > 1) {
      matchedTypes = [matchedTypes[0]];
    }

    const matchedModalities = matchToCatalogPool(
      Array.isArray(parsed.providerModalities) ? parsed.providerModalities : [parsed.providerModalities],
      modalitiesPool
    );

    let finalMatchedModalities = [...matchedModalities];

    if (finalMatchedModalities.length === 0 && modalitiesPool.length > 0) {
      const presencial = modalitiesPool.find((m) => /presencial/i.test(m));
      const online = modalitiesPool.find((m) => /online|virtual/i.test(m));
      const hasTelemedicine = /\b(telemedicina|teleconsulta|consulta\s+virtual|videoconsulta|atenci[oó]n\s+(?:m[eé]dica\s+)?virtual)\b/i.test(fullTextCorpus);
      const hasOnlineMention = !isHealthEntity && /online|virtual|remoto|a distancia|zoom|meet/i.test(fullTextCorpus);
      const hasPresencialMention = /sede|sedes|sucursal|sucursales|consultorio|consultorios|campus|ubicacion|direccion|atencion presencial|visitanos|delegacion|delegaciones|oficinas|espacios de trabajo/i.test(fullTextCorpus) || isHealthEntity;
      if (hasPresencialMention && presencial) finalMatchedModalities.push(presencial);
      if ((hasOnlineMention || hasTelemedicine) && online) finalMatchedModalities.push(online);
      if (finalMatchedModalities.length === 0 && presencial) {
        finalMatchedModalities.push(presencial);
      }
    }

    if (isHealthEntity) {
      const hasTelemedicine = /\b(telemedicina|teleconsulta|consulta\s+virtual|videoconsulta|atenci[oó]n\s+(?:m[eé]dica\s+)?virtual)\b/i.test(fullTextCorpus);
      if (!hasTelemedicine) {
        finalMatchedModalities = finalMatchedModalities.filter((m) => !/online|virtual|remoto|distancia/i.test(m));
        if (finalMatchedModalities.length === 0 && modalitiesPool.length > 0) {
          const pres = modalitiesPool.find((m) => /presencial/i.test(m));
          if (pres) finalMatchedModalities = [pres];
        }
      }
    }

    if (isSportsOrGym) {
      const presMod = modalitiesPool.find((m) => /presencial/i.test(m));
      if (presMod && !finalMatchedModalities.includes(presMod)) {
        finalMatchedModalities.unshift(presMod);
      }
    }

    const matchedPrestaciones = matchToCatalogPool(
      Array.isArray(parsed.prestaciones) ? parsed.prestaciones : [parsed.prestaciones],
      prestacionesPool
    );

    let matchedLanguages = matchToCatalogPool(
      Array.isArray(parsed.languages) ? parsed.languages : [parsed.languages],
      languagesPool
    );
    if (matchedLanguages.length === 0) {
      const esp = languagesPool.find((l) => /espa[nñ]ol|spanish/i.test(l));
      matchedLanguages = esp ? [esp] : (languagesPool.length > 0 ? [] : ["Español"]);
    }

    return {
      success: true,
      data: {
        category: finalCat,
        subcategory: finalSub,
        categorySelections: finalCategories,
        subcategorySelections: matchedSubs,
        providerActivities: cleanActivities,
        providerTypes: matchedTypes,
        providerModalities: finalMatchedModalities,
        prestaciones: matchedPrestaciones,
        languages: matchedLanguages.length ? matchedLanguages : ["Español"],
      },
      estado: "ok",
      evidencias: [context.url, context.publisherName],
      providerUsed,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: TaxonomyAgent] ERROR: ${err.message}`);
    return {
      success: false,
      data: null,
      estado: "sin_datos",
      evidencias: [],
      providerUsed: "none",
      error: `Error al clasificar taxonomía con IA: ${err.message}`,
    };
  }
}

// ============================================================================
// 6. HELPER PARA LIMPIEZA DE CONTENIDO SCRAPEADO
// ============================================================================
export function cleanScrapedHtmlText(html: string): {
  headings: string[];
  paragraphs: string[];
  mainText: string;
} {
  if (!html) return { headings: [], paragraphs: [], mainText: "" };

  function decodeEntities(str: string): string {
    return str
      .replace(/&#8211;/g, "–")
      .replace(/&#8212;/g, "—")
      .replace(/&#8216;/g, "‘")
      .replace(/&#8217;/g, "’")
      .replace(/&#8220;/g, "“")
      .replace(/&#8221;/g, "”")
      .replace(/&#039;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .trim();
  }

  // Strip scripts, styles, iframes, nav, footer, headers, cookies notices, etc.
  let cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, " ")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, " ")
    .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, " ")
    .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, " ")
    .replace(/<header\b[^<]*(?:(?!<\/header>)<[^<]*)*<\/header>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  // Extract headings h1, h2, h3
  const headings: string[] = [];
  const hRegex = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = hRegex.exec(cleaned)) !== null) {
    const text = decodeEntities(hMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    if (text.length > 3 && text.length < 120 && !/cookies|men[uú]|login|iniciar|buscar|search/i.test(text)) {
      headings.push(text);
    }
  }

  // Extract paragraphs
  const paragraphs: string[] = [];
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(cleaned)) !== null) {
    const text = decodeEntities(pMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    if (text.length > 25 && !/cookies|pol[ií]tica de privacidad|todos los derechos reservados|copyright/i.test(text)) {
      paragraphs.push(text);
    }
  }

  const plainText = decodeEntities(cleaned.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

  return {
    headings: Array.from(new Set(headings)).slice(0, 15),
    paragraphs: Array.from(new Set(paragraphs)).slice(0, 15),
    mainText: plainText.slice(0, 4000),
  };
}

export function buildTaxonomyCatalogPromptSection(taxonomies: any): string {
  if (!taxonomies) return "Sin catálogo de taxonomías cargado.";

  const blocks: Array<{
    blockName: string;
    blockTaxonomy?: string;
    parentCategories: Array<{
      name: string;
      categoryTaxonomy?: string;
      subcategories: string[];
    }>;
  }> = Array.isArray(taxonomies.categoryTree) ? taxonomies.categoryTree : [];

  const norm = (s: any) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const actBlocks = blocks.filter((b) => norm(b.blockTaxonomy) === "actividad" || norm(b.blockName).includes("actividad") || norm(b.blockName).includes("sector"));
  const typeBlocks = blocks.filter((b) => {
    const bTax = norm(b.blockTaxonomy);
    const bName = norm(b.blockName);
    if (bName.includes("soluci") || bName.includes("publicaci") || bName.includes("recurso") || bName === "mi perfil" || bName.includes("destinatario")) return false;
    if (["tipo", "tipos"].includes(bTax)) return true;
    return /\b(?:quien\s+lo\s+ofrece|tipo\s+de\s+(?:oferente|entidad|institucion|proveedor))\b/i.test(bName) || bName === "tipo" || bName === "tipos";
  });
  const modBlocks = blocks.filter((b) => norm(b.blockTaxonomy) === "modalidad" || norm(b.blockName).includes("modalidad"));
  const prestacionBlocks = blocks.filter((b) => {
    const bTax = norm(b.blockTaxonomy);
    const bName = norm(b.blockName);
    return ["prestacion", "prestaciones"].includes(bTax) || /recursos?\s+complementarios?|prestacion/i.test(bName);
  });
  const internalOrExcludedBlocks = blocks.filter((b) => {
    const bTax = norm(b.blockTaxonomy);
    const bName = norm(b.blockName);
    return (
      ["idiomas", "idioma", "price", "precio", "internal_status"].includes(bTax) ||
      bName === "idioma" ||
      bName === "idiomas" ||
      bName === "precio" ||
      bName.includes("tipo de publicaci")
    );
  });
  const catBlocks = blocks.filter(
    (b) =>
      !actBlocks.includes(b) &&
      !typeBlocks.includes(b) &&
      !modBlocks.includes(b) &&
      !prestacionBlocks.includes(b) &&
      !internalOrExcludedBlocks.includes(b)
  );
  const otherBlocks: typeof blocks = [];

  const allActOptions = new Set<string>();
  actBlocks.forEach((b) => (b.parentCategories || []).forEach((c) => { if (c.name) allActOptions.add(c.name); }));
  (taxonomies.activities || []).forEach((a: string) => { if (a) allActOptions.add(a); });

  const allTypeOptions = new Set<string>();
  typeBlocks.forEach((b) => (b.parentCategories || []).forEach((c) => { if (c.name) allTypeOptions.add(c.name); }));
  (taxonomies.types || []).forEach((t: string) => { if (t) allTypeOptions.add(t); });

  const allModOptions = new Set<string>();
  modBlocks.forEach((b) => (b.parentCategories || []).forEach((c) => { if (c.name) allModOptions.add(c.name); }));
  (taxonomies.modalities || []).forEach((m: string) => { if (m) allModOptions.add(m); });

  const allPrestacionOptions = new Set<string>();
  prestacionBlocks.forEach((b) => (b.parentCategories || []).forEach((c) => { if (c.name) allPrestacionOptions.add(c.name); }));
  (taxonomies.prestaciones || []).forEach((p: string) => { if (p) allPrestacionOptions.add(p); });

  const languages: string[] = Array.isArray(taxonomies.languages) && taxonomies.languages.length
    ? taxonomies.languages
    : ["Español", "Inglés", "Portugués", "Italiano", "Alemán", "Francés"];

  const lines: string[] = [];

  lines.push("======================================================================");
  lines.push("CATÁLOGO OFICIAL Y CERRADO DE BLOQUES Y CATEGORÍAS (DEFINIDO POR EL ADMINISTRADOR):");
  lines.push("El administrador define y clasifica los bloques del sistema según su tipo de filtro/taxonomía.");
  lines.push("Cada categoría y subcategoría ha sido creada por el administrador. Todo es 100% dinámico.");
  lines.push("");
  lines.push("REGLA FUNDAMENTAL DE EXACTITUD ESTRICTA Y PERTINENCIA SEMÁNTICA (CERO ALUCINACIONES / CERO PLANTILLAS):");
  lines.push("1. RECONOCIMIENTO PREVIO DEL SITIO: Determina primero la identidad, sector y núcleo real de servicios de la web analizada a partir del título, encabezados y contenido extraído (ej: si es un hotel o alojamiento turístico, gimnasio o club deportivo, hospital o centro de salud, estudio de abogados, universidad, escuela, empresa de coworking, etc.).");
  lines.push("2. PERTINENCIA ESTRICTA Y COMPLETA: Selecciona TODAS las opciones del catálogo cuya temática, perfil destinatario, etapa del viaje, tipo de solución, requisitos, duración y prestaciones coincidan GENUINA Y DIRECTAMENTE con lo que la web ofrece.");
  lines.push("3. COMPRENSIÓN SEMÁNTICA CONTEXTUAL DE CANALES Y FUNCIONALIDADES (NO CONFUNDIR EL MEDIO CON LA ACTIVIDAD):");
  lines.push("   - Si la web menciona 'consulta online', 'portal online', 'portal del paciente', 'turnos online', 'plataforma web' o 'trámites digitales':");
  lines.push("     * En un hospital, clínica, sanatorio o centro médico: 'consulta online' o 'portal online' es telemedicina o gestión de turnos para pacientes. NO convierte la actividad en 'Tecnologías de la información y comunicación' ni en informática. Su actividad nuclear sigue siendo Salud / Atención médica, y su modalidad incluye 'Atención online' o 'Híbrido' si existe en el catálogo.");
  lines.push("     * En un gimnasio o club deportivo: tener turnos online o portal web es un medio de gestión deportiva, jamás una empresa de software.");
  lines.push("     * En un hospital universitario (ej: Hospital Universitario UNCUYO): su servicio real para el público es atención hospitalaria y salud para pacientes; jamás lo clasifiques como carreras de grado ni pongas categorías como 'Estudiante'.");
  lines.push("4. OBJETO SOCIAL Y SERVICIOS PRINCIPALES VS NOTICIAS/BLOG ACCESORIO (REGLA FUNDAMENTAL):");
  lines.push("   - Clasifica a la entidad por su ACTIVIDAD ECONÓMICA Y PROPÓSITO CENTRAL (lo que ofrece como establecimiento o institución), NUNCA por artículos de noticias, publicaciones de prensa o convocatorias internas.");
  lines.push("   - EN UN HOSPITAL, CLÍNICA O SANATORIO: Su propósito es brindar ATENCIÓN MÉDICA Y SALUD. Si la web contiene notas de prensa o avisos sobre 'Convocatoria laboral para médicos', 'Concurso de cargos', 'Curso de suturas', 'Talleres' o 'Formación continua':");
  lines.push("     * El hospital NO es una academia de cursos, ni un portal de convocatorias laborales, ni una agencia de empleo.");
  lines.push("     * ESTÁ TERMINANTEMENTE PROHIBIDO clasificarlo en categorías como 'Curso o formación', 'Convocatoria', 'Empleo' o 'Becas'.");
  lines.push("     * En 'providerActivities', su actividad nuclear es ÚNICAMENTE 'Salud y asistencia social' (o la actividad médica afín del catálogo). ESTÁ TERMINANTEMENTE PROHIBIDO agregar 'Educación y formación' a un hospital.");
  lines.push("   - EN UNA UNIVERSIDAD, INSTITUTO UNIVERSITARIO O COLEGIO (ej: Universidad Siglo 21, UBA, UNCUYO):");
  lines.push("     * Su actividad nuclear en 'providerActivities' es ÚNICAMENTE 'Educación y formación'.");
  lines.push("     * ESTÁ TERMINANTEMENTE PROHIBIDO agregar 'Salud y asistencia social' a una universidad simplemente porque ofrezca carreras o titulaciones en Medicina, Enfermería, Nutrición o Psicología.");
  lines.push("   - EN UN HOTEL, HOSTEL, APART HOTEL O ALOJAMIENTO TURÍSTICO (ej: Hotel Mendoza, etc.):");
  lines.push("     * Su actividad nuclear en 'providerActivities' es 'Hostelería, alojamiento y turismo'.");
  lines.push("     * En 'prestaciones' (Recursos complementarios incluidos), DEBES incluir 'Alojamiento' (y 'Alimentación y supermercado' si ofrece restaurante/desayuno incluido relevante).");
  lines.push("     * En 'categorySelections', evalúa todos los bloques transversales que apliquen al viajero/huésped: en 'Etapa de mi plan' ('Preparando el viaje', 'Recién llegado al destino'), en 'Mi perfil' ('Particular sin definir', 'Profesional', 'Estudiante' si aplica), en 'Tipo de solución' ('Servicio especializado'), en 'Requisitos para avanzar' ('Requiere pago o inversión'), y en 'Duración estimada' ('1 - 4 semanas' o 'Indistinto').");
  lines.push("5. MUTUA EXCLUSIVIDAD DE TIPO DE OFERENTE ('providerTypes'):");
  lines.push("   - Una entidad NUNCA puede ser 'Organismo público' e 'Institución privada' / 'Empresa' a la vez. Elige solo una según la naturaleza legal real.");
  lines.push("   - Si pertenece a una universidad pública nacional o ente estatal (ej: Hospital Universitario UNCUYO, UBA, etc.), su tipo es EXCLUSIVAMENTE 'Organismo público'. NUNCA incluyas 'Institución privada' ni 'Empresa'.");
  lines.push("   - Si es privada, es 'Institución privada' o 'Empresa', nunca 'Organismo público'.");
  lines.push("6. PROHIBIDO VINCULAR ACTIVIDADES O CATEGORÍAS POR FRASES ACCESORIAS O ESLÓGANES (EJEMPLO CRÍTICO: 'CUIDAMOS TU SALUD'):");
  lines.push("   - Si una web es de deportes, gimnasio, club, oficinas/coworking (ej: Regus), educación, hotel/turismo o consultoría y dice frases como 'cuidamos tu salud', 'bienestar', 'spa', 'asistencia personalizada', 'sede social', o menciona industrias de clientes como 'empresas de tecnología, agricultura y energía', ESTÁ TERMINANTEMENTE PROHIBIDO asignarle 'Salud y asistencia social', categorías de salud/medicina, o 'Agricultura, ganadería y pesca'.");
  lines.push("   - Si una página de deportes, hotel o gimnasio menciona 'trámites' o 'gestiones' en su menú, ESTÁ TERMINANTEMENTE PROHIBIDO seleccionar 'Gestiones migratorias y visas' o ramas legales.");
  lines.push("7. INDEPENDENCIA ABSOLUTA DE LA URL: La URL sirve únicamente para la descarga técnica del sitio. No clasifiques por la extensión o palabras del dominio (.edu, .gob, .org, etc.) si el contenido real del sitio es otro.");
  lines.push("8. CATÁLOGO ESTRICTAMENTE CERRADO Y CERO INVENCIÓN: Trabaja SIEMPRE con las taxonomías, bloques, categorías, subcategorías, prestaciones e idiomas que el administrador creó en el catálogo oficial de abajo.");
  lines.push("9. EVALUACIÓN COMPLETA MULTI-BLOQUE: Examina TODOS los bloques creados por el administrador y selecciona TODAS las opciones de distintos bloques que genuinamente correspondan a la web con total exactitud.");
  lines.push("");

  lines.push("1. SECCIÓN ACTIVIDADES ('providerActivities' - Array de strings):");
  lines.push("Examina los bloques de actividad y selecciona ÚNICAMENTE la/s actividad/es reales creadas en el catálogo que definan el núcleo económico de la entidad (o [] si ninguna aplica):");
  if (actBlocks.length > 0) {
    actBlocks.forEach((b) => {
      lines.push(`  Bloque: "${b.blockName}"`);
      (b.parentCategories || []).forEach((c) => {
        lines.push(`   - "${c.name}"`);
      });
    });
  } else if (allActOptions.size > 0) {
    allActOptions.forEach((a) => lines.push(`   - "${a}"`));
  } else {
    lines.push('   (No hay actividades definidas en el catálogo. Si no aplica ninguna, devuelve array vacío [])');
  }
  lines.push("");

  lines.push("2. SECCIÓN TIPO DE OFERENTE / QUIÉN LO OFRECE ('providerTypes' - Array de strings):");
  lines.push("Examina los bloques de tipo y selecciona el perfil según las opciones creadas en el catálogo (ej: Organismo público para entes estatales/municipales, Institución privada para privados):");
  if (typeBlocks.length > 0) {
    typeBlocks.forEach((b) => {
      lines.push(`  Bloque: "${b.blockName}"`);
      (b.parentCategories || []).forEach((c) => {
        lines.push(`   - "${c.name}"`);
      });
    });
  } else if (allTypeOptions.size > 0) {
    allTypeOptions.forEach((t) => lines.push(`   - "${t}"`));
  } else {
    lines.push('   (No hay tipos definidos en el catálogo. Si no aplica ninguno, devuelve array vacío [])');
  }
  lines.push("");

  lines.push("3. SECCIÓN MODALIDAD DE SERVICIO ('providerModalities' - Array de strings):");
  lines.push("Examina los bloques de modalidad y selecciona las modalidades reales del catálogo que ofrezca la web:");
  if (modBlocks.length > 0) {
    modBlocks.forEach((b) => {
      lines.push(`  Bloque: "${b.blockName}"`);
      (b.parentCategories || []).forEach((c) => {
        lines.push(`   - "${c.name}"`);
      });
    });
  } else if (allModOptions.size > 0) {
    allModOptions.forEach((m) => lines.push(`   - "${m}"`));
  } else {
    lines.push('   (No hay modalidades definidas en el catálogo. Si no aplica ninguna, devuelve array vacío [])');
  }
  lines.push("");

  lines.push("4. SECCIÓN PROPUESTA O PUBLICACIÓN - CATEGORÍAS Y SUBCATEGORÍAS ('categorySelections' y 'subcategorySelections'):");
  lines.push("El administrador ha creado MÚLTIPLES BLOQUES de categorías en el sistema (ejemplos: Categoría temática, Etapa de mi plan, Mi perfil, Tipo de solución, Requisitos para avanzar, Duración estimada).");
  lines.push("");
  lines.push("*** REGLA SUPREMA DE EVALUACIÓN MULTI-BLOQUE Y CERO ALUCINACIONES ***:");
  lines.push("1. El catálogo de categorías y subcategorías es ESTRICTAMENTE CERRADO y administrado por el usuario.");
  lines.push("2. DEBES EXAMINAR CADA UNO DE LOS BLOQUES listados abajo (recorre bloque por bloque):");
  lines.push("   - Para CADA BLOQUE que aplique a la entidad analizada, selecciona en 'categorySelections' todas las opciones que concuerden con los servicios, destinatarios, etapa del plan, tipo de solución, requisitos o duración reales del sitio web.");
  lines.push("   - NO dejes 'categorySelections' vacío: incluso si el bloque temático 'Categoría' no tiene el rubro específico (ej: para un hotel o comercio), SIEMPRE aplican los bloques transversales como 'Etapa de mi plan' (ej: 'Preparando el viaje', 'Recién llegado al destino'), 'Mi perfil' (ej: 'Particular sin definir', 'Profesional', 'Estudiante'), 'Tipo de solución' (ej: 'Servicio especializado', 'Programa', 'Curso o formación'), 'Requisitos para avanzar' (ej: 'Requiere pago o inversión', 'Requiere documentación', 'Sin requisitos previos') y 'Duración estimada' (ej: '1 - 4 semanas', 'Indistinto').");
  lines.push("   - Si una categoría seleccionada posee subcategorías y alguna describe con exactitud el servicio, agrégala en 'subcategorySelections'.");
  lines.push("   - ÚNICAMENTE selecciona opciones que existan explícitamente en el catálogo oficial de abajo. ESTÁ TERMINANTEMENTE PROHIBIDO inventar nombres.");
  lines.push("");
  lines.push("Estructura de Bloques de Categorías disponibles:");
  if (catBlocks.length > 0) {
    catBlocks.forEach((b) => {
      lines.push(`=== BLOQUE: "${b.blockName}" (Taxonomía: ${b.blockTaxonomy || "categoria"}) ===`);
      (b.parentCategories || []).forEach((cat) => {
        lines.push(`  - Categoría: "${cat.name}"${cat.categoryTaxonomy && cat.categoryTaxonomy !== "categoria" ? ` [Taxonomía propia: ${cat.categoryTaxonomy}]` : ""}`);
        if (cat.subcategories && cat.subcategories.length) {
          lines.push(`    Subcategorías: ${cat.subcategories.map((s) => `"${s}"`).join(", ")}`);
        } else {
          lines.push("    Subcategorías: (ninguna)");
        }
      });
      lines.push("");
    });
  } else if (taxonomies.categories && taxonomies.categories.length) {
    taxonomies.categories.forEach((c: string) => lines.push(`  - Categoría: "${c}"`));
  }
  if (otherBlocks.length > 0) {
    lines.push("OTROS BLOQUES Y CATEGORÍAS DISPONIBLES:");
    otherBlocks.forEach((b) => {
      lines.push(`=== BLOQUE: "${b.blockName}" (Taxonomía: ${b.blockTaxonomy}) ===`);
      (b.parentCategories || []).forEach((c) => lines.push(`  - "${c.name}"`));
    });
  }
  lines.push("");

  lines.push("5. SECCIÓN PRESTACIONES / RECURSOS COMPLEMENTARIOS INCLUIDOS ('prestaciones' - Array de strings):");
  lines.push("Examina las prestaciones del catálogo y selecciona TODAS las que la entidad ofrezca o incluya genuinamente en sus servicios (ej: 'Alojamiento' para hoteles/residencias/hospedajes, 'Cursos e idiomas' para universidades/academias/institutos, 'Visas' para estudios migratorios, 'Transporte y movilidad' si brinda traslados/transporte, 'Alimentación y supermercado' si ofrece gastronomía/comedor/desayuno relevante, etc.):");
  if (allPrestacionOptions.size > 0) {
    allPrestacionOptions.forEach((p) => lines.push(`  - "${p}"`));
  } else {
    lines.push('  (No hay prestaciones definidas en el catálogo)');
  }
  lines.push("");

  lines.push("6. SECCIÓN IDIOMAS ('languages' - Array de strings):");
  lines.push("Selecciona ÚNICAMENTE del catálogo de abajo los idiomas reales en los que está escrita la web o en los que explícitamente declara brindar atención/servicios (PROHIBIDO inventar idiomas o agregar idiomas solo porque mencione países):");
  languages.forEach((l) => lines.push(`  - "${l}"`));
  lines.push("======================================================================");

  return lines.join("\n");
}

// ============================================================================
// 7. UNIFIED PUBLICATION AGENT (UN SOLO LLAMADO DE IA INTEGRAL DE MÁXIMA EFICIENCIA)
// ============================================================================
export interface UnifiedPublicationInput {
  context: CleanScrapedContext;
  customTitlePrompt?: string;
  customDescriptionPrompt?: string;
  customBlocks?: CustomScraperBlock[];
  taxonomies?: any;
  includeScoreScout?: boolean;
}

export interface UnifiedPublicationOutput {
  title: string;
  titleI18n: I18nRecord;
  description: string;
  descriptionI18n: I18nRecord;
  extraDescriptions: ExtraDescriptionBlock[];
  providerInfo: string;
  providerInfoI18n: I18nRecord;
  activityCity?: string;
  activityCountry?: string;
  applicationDeadline?: string;
  offerPrice?: string;
  offerCurrency?: string;
  offerPricePeriod?: string;
  receivingCountriesMode?: "all" | "only" | "except";
  receivingCountries?: string[];
  detectedPublisherName?: string;
  detectedAddress?: string;
  detectedCity?: string;
  detectedCountry?: string;
  detectedRating?: string;
  detectedReviewCount?: string;
  detectedFoundingYear?: string;
  detectedCommentsUrl?: string;
  headquarterLocations?: Array<{ country: string; city: string; address?: string; mapUrl: string }>;
  taxonomyData: TaxonomyAgentData;
  providerUsed: string;
}

export async function runUnifiedPublicationAgent(
  input: UnifiedPublicationInput
): Promise<AgentResult<UnifiedPublicationOutput>> {
  const { context, taxonomies } = input;
  const cleanName = cleanTitleString(context.publisherName || context.rawPageTitle || "Establecimiento");
  const entityName = cleanName.split(/\s*[-–—|]\s*/)[0].trim() || cleanName;
  const cleanPublisher = cleanTitleString(context.publisherName || entityName);
  const locationText = [context.city, context.country].filter(Boolean).join(", ");
  const titlePrompt = (input.customTitlePrompt || "").trim();
  const descPrompt = (input.customDescriptionPrompt || "").trim();
  const customBlocksList = Array.isArray(input.customBlocks)
    ? input.customBlocks.filter((b) => b && b.title && b.title.trim())
    : [];

  const isNonCatBlock = (b: any) => {
    const bt = String(b?.blockTaxonomy || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const bn = String(b?.blockName || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (["actividad", "tipo", "tipos", "modalidad", "prestacion", "prestaciones", "idiomas", "idioma", "price", "precio", "internal_status"].includes(bt)) return true;
    if (bn.includes("actividad") || bn.includes("modalidad") || bn.includes("quien lo ofrece") || bn.includes("recursos complementarios") || bn.includes("prestacion") || bn === "idioma" || bn === "idiomas" || bn === "precio" || bn.includes("tipo de publicaci")) return true;
    return false;
  };
  const INTERNAL_STATUS_NAMES = new Set(["basica", "verificada", "partner", "recurso complementario", "precio a convenir"]);
  const allParentCategoriesFromTree = (taxonomies?.categoryTree || [])
    .filter((b: any) => !isNonCatBlock(b))
    .flatMap((b: any) => (b.parentCategories || []).map((p: any) => p.name));
  const catPool: string[] = Array.from(
    new Set(
      [...(taxonomies?.categories || []), ...allParentCategoriesFromTree]
        .filter((c: any) => c && !INTERNAL_STATUS_NAMES.has(String(c).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()))
    )
  );

  const allSubcategoriesFromTree = (taxonomies?.categoryTree || [])
    .filter((b: any) => !isNonCatBlock(b))
    .flatMap((b: any) => (b.parentCategories || []).flatMap((p: any) => p.subcategories || []));
  const subPool: string[] = Array.from(new Set([...(taxonomies?.subcategories || []), ...allSubcategoriesFromTree].filter(Boolean)));

  const activitiesPool: string[] = taxonomies?.activities || [];
  const typesPool: string[] = taxonomies?.types || [];
  const modalitiesPool: string[] = taxonomies?.modalities || [];
  const prestacionesFromTree = (taxonomies?.categoryTree || [])
    .filter((b: any) => {
      const bt = String(b?.blockTaxonomy || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const bn = String(b?.blockName || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return ["prestacion", "prestaciones"].includes(bt) || bn.includes("recursos complementarios") || bn.includes("prestacion");
    })
    .flatMap((b: any) => (b.parentCategories || []).map((p: any) => p.name));
  const prestacionesPool: string[] = Array.from(new Set([...(taxonomies?.prestaciones || []), ...prestacionesFromTree].filter(Boolean)));
  const languagesPool: string[] = taxonomies?.languages || ["Español", "Inglés", "Portugués", "Italiano", "Alemán", "Francés"];

  let customBlocksDirective = "";
  if (customBlocksList.length > 0) {
    customBlocksDirective =
      `\n=== BLOQUES PERSONALIZADOS OBLIGATORIOS (DEBES GENERAR CADA UNO EN "customBlocks") ===\n` +
      customBlocksList
        .map(
          (b, i) =>
            `[Bloque ${i + 1}] Título: "${b.title}"\nDirectiva del administrador: "${b.prompt || "Generar contenido estructurado y relevante para este bloque."}"`
        )
        .join("\n\n");
  }

  const taxonomySectionPrompt = buildTaxonomyCatalogPromptSection(taxonomies);

  const systemPrompt = `Eres el Director Editorial y Clasificador de Taxonomías Senior de Travelgrin.
Tu objetivo es auditar el sitio web y generar una publicación completa, atractiva y de alta calidad para la entidad, CUMPLIENDO RIGUROSAMENTE LAS DIRECTIVAS EDITORIALES DEL ADMINISTRADOR Y CLASIFICANDO CORRECTAMENTE SUS TAXONOMÍAS.

HIERARQUÍA DE AUTORIDAD EDITORIAL (REGLAS SUPREMAS):
1. AUTORIDAD EDITORIAL SUPREMA: Las instrucciones del administrador son la regla NÚMERO UNO:
   - TÍTULO: Si el administrador proporcionó una directiva para el título ("${titlePrompt}"), DEBES ADAPTARTE DIRECTAMENTE A LO QUE PIDIÓ (incluso si pide emojis, palabras clave de alto impacto o estilo libre). Si pidió un ángulo, enfoque o palabras clave específicas (ej: inscripciones, innovación, calidad, tecnología, etc.), ese ángulo DEBE SER EL CORAZÓN DEL TÍTULO redactado de manera 100% original, creativa y vendedora.
     * REGLA ESTRICTA DE LÍMITE DE PALABRAS Y EXTENSIÓN: Si el administrador indica un límite de palabras (ej: "máximo 25 palabras", "un límite de 25 palabras", "hasta 20 palabras", "menos de 15 palabras", "tope de 25 palabras"): CUMPLE ESTRICTAMENTE Y NO SUPERES esa cantidad de palabras bajo ninguna circunstancia. Cuenta las palabras con exactitud antes de emitir la respuesta. Además, redacta un titular completo, llamativo y atractivo que aproveche bien la extensión solicitada (ej: si pide hasta 25 palabras, aprovecha una extensión sustancial de 15 a 25 palabras; no devuelvas un título telegráfico de solo 5 palabras).
     * MÁXIMA LIBERTAD Y CERO PLANTILLAS: El administrador puede pedir cualquier estilo, extensión, enfoque o instrucción en el prompt de título. Adáptate 100% a lo que pide sin recurrir a plantillas fijas. Redacta un titular original, único y fresco basado estrictamente en el contenido real de la página web y en el estilo pedido por el administrador.
     * PROHIBIDO COPIAR EL TÍTULO ORIGINAL: Si el administrador dio una instrucción de título, ESTÁ TERMINANTEMENTE PROHIBIDO devolver el título original de la web o una copia textual de la etiqueta title. Redacta un nuevo titular comercial según lo pedido.
     * REGLA ESTRICTA DE RESTRICCIÓN NEGATIVA DE NOMBRE: Si el administrador pide que el título NO contenga el nombre de la institución (ej: 'que no contenga el nombre de la institucion', 'sin el nombre', 'no incluir el nombre', 'sin mencionar la institucion'), ESTÁ TERMINANTEMENTE PROHIBIDO incluir '${entityName}' o el nombre de la institución en el título. Genera ÚNICAMENTE el titular o eslogan publicitario/comercial de alto impacto, enfocado directamente en la propuesta de valor sin mencionar a la entidad.
     * Si NO pidió omitir el nombre, puedes integrar el nombre de la institución si encaja armónicamente con la propuesta atractiva de valor, o enfocar el titular comercialmente según lo pedido.
     * JAMÁS devuelvas las palabras de la instrucción como parte del título (ej: si pide "Especialista en marketing y haz un título...", NO escribas "Especialista en marketing..." en el título). NUNCA devuelvas solo el nombre seco si se pidió impacto.
   - DESCRIPCIÓN PRINCIPAL ('description'): ${
     descPrompt
       ? `EL PROMPT DEL ADMINISTRADOR REEMPLAZA CUALQUIER PROMPT BASE DE DESCRIPCIÓN. Sigue EXCLUSIVAMENTE este prompt para redactar y estructurar el campo "description" en HTML (<p>, <strong>, <br/>, <ul>, <li>): "${descPrompt}". No agregues subtítulos fijos ni estructuras que no estén pedidas en ese prompt.`
       : `Redacta una descripción profesional y detallada en párrafos HTML <p>...</p> sobre qué trata la institución, qué ofrece y sus servicios reales sin usar plantillas genéricas.`
   }
   - BLOQUES PERSONALIZADOS: Genera cada bloque solicitado en el array "customBlocks" DE FORMA COMPLETA Y SIN RECORTES.
     * COMPLETITUD OBLIGATORIA: Desarrolla TODAS las secciones, subtítulos, puntos y apartados pedidos en la directiva de cada bloque de principio a fin. NO abrevies, NO cortes el bloque tras 1 o 2 secciones ni omitas apartados del prompt.
     * TÍTULO TEMÁTICO: El Título del bloque define la temática central si el prompt solo especifica formato, estilo o colores (ej: si el título es "Preguntas Frecuentes", el contenido DEBE ser de preguntas frecuentes sobre los servicios y ofertas reales del sitio).
     * CONTEXTO Y CONTINUIDAD: Si el administrador pide tener en cuenta la descripción o bloques anteriores, revísalos e integra la información manteniendo total coherencia.
     * PREGUNTAS FRECUENTES Y CANTIDAD: Formula preguntas inteligentes y respuestas claras sobre los servicios del sitio en formato HTML. Respeta RIGUROSAMENTE la CANTIDAD de preguntas pedidas (ej: si pide "2 preguntas", genera EXACTAMENTE 2 preguntas y 2 respuestas, NI UNA MÁS NI UNA MENOS).
     * PROHIBIDO WIZARDS/BOTONES: ESTÁ ESTRICTAMENTE PROHIBIDO tomar botones o etiquetas de filtros/wizards de formularios de la web (como "¿Qué estás buscando?", "¿Cuál va a ser tu próximo paso?").
     * COLORES, LETRA NEGRA GRUESA / NEGRITA Y FORMATO: Si el administrador pide "letra negra gruesa", "letras negras gruesas", "letra gruesa", "negrita", "negro grueso" o "bold" en partes específicas (preguntas, respuestas, títulos, frases o palabras clave), envuelve EXACTAMENTE y ÚNICAMENTE las partes solicitadas en <strong style="color: #000000; font-weight: 700;">...</strong>. Si pide otros colores específicos (ej: "preguntas en rojo y su respuesta en negro" o "de azul el título"), APLICA EL ESTILO EN LÍNEA: <p><strong style="color: #dc2626; font-weight: 700;">¿Pregunta en rojo?</strong><br/><span style="color: #000000;">Respuesta en negro...</span></p>. Si pide emojis o íconos, inclúyelos libremente.
   - INFORMACIÓN DEL OFERENTE ('providerInfo'): Resumen institucional conciso de 1 o 2 oraciones (máximo 40 palabras) pero MUY rico, concreto y personalizado, basado EXCLUSIVAMENTE en los servicios y características reales de la entidad. En cada scraping, redacta una descripción institucional única y fresca sin usar jamás plantillas genéricas como "es un establecimiento y prestador de servicios en..." ni mencionar términos de otros sectores (nunca menciones cuerpo médico o atención sanitaria si no es un centro de salud).
2. CERO PLANTILLAS RÍGIDAS FIJAS: No uses esquemas estáticos repetitivos. Cada publicación debe redactarse a medida según la actividad real de la entidad y las instrucciones del administrador.
3. Fidelidad factual, Sedes y Reputación Real en Google Maps:
   - Basa los textos en los servicios, ofertas, propuestas y datos reales de la web de "${entityName}".
   - 'detectedFoundingYear': Año real y verdadero en que se fundó la institución o comenzó sus actividades históricas SOLO si se menciona explícitamente en el texto del sitio web analizado o si es un hecho institucional histórico comprobado de esa misma institución (ej: "1987", "1969", "1903", "1995", "1821"). Si no existe un año real de fundación comprobado de la entidad en la web, DEBES DEVOLVER OBLIGATORIAMENTE "0". TOTALMENTE PROHIBIDO inventar años, TOTALMENTE PROHIBIDO usar años de fundación de ciudades o provincias, y TOTALMENTE PROHIBIDO tomar el año de copyright del pie de página de la web (como "2024", "2025" o "2026").
   - Fecha de referencia: ${new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}. Devuelve applicationDeadline en YYYY-MM-DD cuando la fuente indique el cierre de postulación de esta oferta.
   - Devuelve activityCity y activityCountry exclusivamente para el lugar explícito de la actividad. Ignora sedes, contactos y Google Maps para estos campos. Usa cadena vacía cuando falte evidencia.
    - PRECIO Y PERÍODO (REGLA ESTRICTA): Devuelve "offerPrice" ÚNICAMENTE con el importe numérico real si está publicado explícitamente en la web (y "offerCurrency" con su código ISO, ej: ARS, USD, EUR; y "offerPricePeriod" con uno de: "one_time", "hour", "day", "week", "month", "year" o "" si no especifica). Si en la web NO aparece ningún precio numérico concreto, DEBES devolver "offerPrice": "Precio a convenir", "offerCurrency": "" y "offerPricePeriod": "".
    - PAÍSES QUE RECIBE / FILTRO POR PASAPORTE (REGLA ESTRICTA): Devuelve "receivingCountriesMode" ("all" | "only" | "except") y "receivingCountries" (array de países en español).
      * Si la web indica explícitamente que aplica a nacionalidades/pasaportes específicos (ej: "ciudadanos del Mercosur", "solo ciudadanos de España, Italia y Francia", "países con convenio Working Holiday: ..."), devuelve "receivingCountriesMode": "only" y lista esos países exactos en "receivingCountries".
      * Si la web indica explícitamente que excluye ciertas nacionalidades (ej: "para extranjeros no residentes en Argentina"), devuelve "receivingCountriesMode": "except" y el/los país(es) excluidos (ej: ["Argentina"]).
      * Si la web NO especifica ninguna restricción de nacionalidad o pasaporte, devuelve OBLIGATORIAMENTE "receivingCountriesMode": "all" y "receivingCountries": []. NUNCA inventes listas de países sin evidencia explícita.
    - REQUISITOS PARA AVANZAR (REGLA DE EXCLUSIÓN MUTUA): Si en 'categorySelections' marcas "Requiere documentación", "Requiere idioma", "Requiere pago o inversión" o cualquier otro requisito concreto, ESTÁ PROHIBIDO marcar también "Sin requisitos previos".
    - NOMBRE DEL OFERENTE Y CIUDAD EN TRÁMITES GUBERNAMENTALES: NUNCA pongas solo el nombre del país (ej: "Argentina") como 'detectedPublisherName'; usa el nombre del organismo o entidad real (ej: "Dirección Nacional de Migraciones"). Si un trámite es nacional u online sin sede única de actividad, deja "activityCity": "".
   - 'detectedRating': Calificación promedio numérica EXACTA de 1.0 a 5.0 que tiene el establecimiento en Google Maps de su SEDE PRINCIPAL (Casa Central / Sede Matriz). Si viene informada en los datos reales de referencia ("Calificación verificada"), DEVUÉLVELA EXACTAMENTE SIN CAMBIARLA (ej: "4.0"). Si no viene informada pero conoces la valoración verídica en Google Maps de la sede principal de esta institución, indícala con exactitud. Si la institución realmente no posee ficha o no tiene valoraciones en Google Maps, pon "0". NUNCA inventes puntuaciones arbitrarias.
   - 'detectedReviewCount': Cantidad EXACTA de reseñas / comentarios reales en Google Maps de esa sede principal. Si viene informada en los datos reales de referencia ("Reseñas verificadas"), DEVUÉLVELA EXACTAMENTE SIN CAMBIARLA (ej: "1401", "776"). Si no viene informada pero conoces la cantidad de opiniones en Google Maps de su sede principal, indícala. Si realmente no posee comentarios en Google Maps, pon "0". NUNCA inventes números redondos ficticios como 500 o 200.
   - 'detectedAddress': Dirección física EXACTA y completa de la SEDE PRINCIPAL actual según Google Maps (calle, número y ciudad, ej: "Rosario de Sta. Fe 231 Piso 5, Córdoba"). NUNCA tomes direcciones antiguas o sedes históricas anteriores mencionadas en noticias o publicaciones viejas si la institución se mudó o tiene informada una dirección actual en Google Maps / pie de página.
   - 'detectedCommentsUrl': Enlace directo a Google Maps de la ficha o reseñas de la sede principal (preferentemente enlace oficial o con CID verificado).
   - 'headquarterLocations': REGLA DE MÁXIMA CAPTURA DINÁMICA DE SEDES FÍSICAS (CAMPUS, SUCURSALES, DELEGACIONES, CENTROS REGIONALES):
     Para CUALQUIER entidad analizada (universidad, instituto, hospital, centro de salud, empresa, comercio, etc.):
     DEBES IDENTIFICAR Y LISTAR EN 'headquarterLocations' LA MAYOR CANTIDAD DE SEDES FÍSICAS POSIBLE de esta entidad.
     Aprovecha todas las ciudades y direcciones físicas detectadas en los datos del scraping, así como el contenido del sitio web y tu conocimiento sobre la presencia real de la entidad.
     * REGLA ESTRICTA DE CALLES CON NOMBRES DE CIUDADES: Si el nombre de una calle contiene el nombre de una ciudad o prócer (ej: 'Rosario de Santa Fe 231' en Córdoba, 'Av. Córdoba 1551' en Buenos Aires, 'Calle Mendoza 350' en San Juan), ES UNA CALLE Y NUNCA UNA SEDE ADICIONAL. ESTÁ TERMINANTEMENTE PROHIBIDO crear una sede en 'Rosario' cuando la dirección es 'Rosario de Santa Fe' en Córdoba.
     * REGLA DE SEDE PRINCIPAL EN CABEZA: El primer elemento de 'headquarterLocations' SIEMPRE debe ser la sede principal actual verificada (ej: en Córdoba con su dirección actual).
     Si la entidad cuenta con presencia física en múltiples ciudades o provincias (ej: Buenos Aires, Mendoza, Rosario, Córdoba, Salta, San Juan, Neuquén, La Plata, San Isidro, Lanús, Santa Fe, etc.), DEBES GENERAR UN ELEMENTO PARA CADA SEDE FÍSICA con:
     * 'country': País (ej: "Argentina")
     * 'city': Nombre de la ciudad de la sede (ej: "Mendoza", "Córdoba", "Rosario", "Buenos Aires", "San Juan", "Salta", "Neuquén", etc.)
     * 'address': Dirección física real y exacta de esa sede en Google Maps (calle y número real). Si no se conoce la calle exacta de esa sede pero se conoce la ciudad o campus, pon el nombre del campus o dirección aproximada; si está informada en las direcciones detectadas del scraping, úsala con precisión.
     * 'mapUrl': URL directa de Google Maps con la búsqueda precisa incluyendo el nombre de la institución, dirección física exacta, ciudad y país: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(Nombre + ", " + (Dirección ? Dirección + ", " : "") + Ciudad + ", " + País).
4. CLASIFICACIÓN TAXONÓMICA DINÁMICA Y FIDELIDAD AL CONTENIDO RASPADO (CERO PLANTILLAS):
   - El administrador crea los bloques con taxonomías: actividad, modalidad, tipos, categoria, prestacion, idiomas.
   - Basa la categorización en lo que la página web REALMENTE hace y ofrece según el scraping.
   - 'providerActivities': Selecciona en array las actividades nucleares centrales EXCLUSIVAMENTE de la sección ACTIVIDADES del catálogo de abajo que definan el sector económico real. Si ninguna actividad del catálogo aplica, devuelve array vacío []. NUNCA inventes nombres ni selecciones actividades no afines (como agricultura para deportes, etc.).
   - 'providerTypes': Array de tipos EXCLUSIVAMENTE de la sección TIPO DE OFERENTE del catálogo de abajo que concuerden con la entidad (ej: "Organismo público" para entes municipales/estatales, "Institución privada" para negocios privados, "ONG" para fundaciones). Si ninguno aplica, devuelve array vacío [].
   - 'providerModalities': Array de modalidades EXCLUSIVAMENTE de la sección MODALIDAD del catálogo según cómo preste sus servicios la web ("Atención presencial", "Atención online", etc.).
   - 'categorySelections': Array con las categorías de los bloques de categoría del catálogo que correspondan a la web. ATENCIÓN: El catálogo cuenta con DIVERSOS BLOQUES DE CATEGORÍAS (ej: Categoría temática, Etapa de mi plan, Mi perfil, Tipo de solución, Requisitos para avanzar, Duración estimada). DEBES EVALUAR CADA BLOQUE y seleccionar en 'categorySelections' las categorías adecuadas para cada bloque según lo que ofrece la entidad. NO te limites a una sola categoría; selecciona las opciones correctas de cada bloque sin inventar nombres que no estén en el catálogo.
   - 'subcategorySelections': Array con las subcategorías específicas hijas del catálogo que apliquen (o array vacío [] si ninguna aplica).
   - 'prestaciones': Array con las prestaciones / recursos complementarios incluidos de la sección PRESTACIONES del catálogo que la web ofrezca genuinamente (ej: "Alojamiento" para hoteles/hospedajes, "Cursos e idiomas" para instituciones educativas/idiomas, "Visas" para estudios migratorios, etc.).
   - 'languages': Array con los idiomas comprobados de atención en la web.
5. REGLA DE IDIOMA Y TRADUCCIÓN (ESTRICTA):
   - Redacta TODOS los campos (título, descripción principal, bloques personalizados e información del proveedor) EXCLUSIVAMENTE en ESPAÑOL.
   - NO generes ni traduzcas a inglés, portugués ni italiano. Los campos se traducirán posteriormente desde el panel de control.
6. Formato estricto: Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta estructura:
{
  "title": "Título comercial y atractivo en español",
  "description": "<p>Primer párrafo en español...</p><p>Segundo párrafo en español...</p>",
  "customBlocks": [
    {
      "title": "Nombre del bloque",
      "body": "<p>Contenido HTML en español...</p>"
    }
  ],
  "providerInfo": "Resumen institucional conciso y rico en español de 1 o 2 oraciones (tomando lo mejor de la descripción sin plantillas genéricas)",
  "activityCity": "",
  "activityCountry": "",
  "offerPrice": "Precio a convenir",
  "offerPricePeriod": "",
  "receivingCountriesMode": "all",
  "receivingCountries": [],
  "offerCurrency": "",
  "applicationDeadline": "",
  "detectedPublisherName": "Nombre real de la marca, empresa, agencia o institución (ej: 'Regus', 'Universidad Nacional de Cuyo', 'Hospital Italiano'). JAMÁS pongas un eslogan descriptivo o título de página como 'Espacios de trabajo flexibles en Argentina'",
  "detectedAddress": "De los Latinos 8555, X5008 Córdoba",
  "detectedFoundingYear": "0",
  "detectedRating": "4.0",
  "detectedReviewCount": "1401",
  "detectedCommentsUrl": "https://www.google.com/maps/search/?api=1&query=...",
  "headquarterLocations": [
    {
      "country": "Argentina",
      "city": "Córdoba",
      "address": "De los Latinos 8555",
      "mapUrl": "https://www.google.com/maps/search/?api=1&query=Universidad%20Siglo%2021%2C%20De%20los%20Latinos%208555%2C%20C%C3%B3rdoba%2C%20Argentina"
    },
    {
      "country": "Argentina",
      "city": "Buenos Aires",
      "address": "Av. Córdoba 1551",
      "mapUrl": "https://www.google.com/maps/search/?api=1&query=Universidad%20Siglo%2021%2C%20Av.%20C%C3%B3rdoba%201551%2C%20Buenos%20Aires%2C%20Argentina"
    }
  ],
  "category": "Nombre de la primera categoría principal seleccionada (o \"\" si ninguna aplica)",
  "subcategory": "Nombre de la subcategoría afín seleccionada (o \"\" si ninguna aplica)",
  "categorySelections": ["Categoría del bloque Temática", "Opción del bloque Etapa de mi plan", "Opción del bloque Mi perfil", "Opción del bloque Tipo de solución", "Opción del bloque Requisitos para avanzar", "Opción del bloque Duración estimada"],
  "subcategorySelections": ["Subcategoría hija correspondiente si aplica (o [] si ninguna)"],
  "prestaciones": ["Prestación o recurso complementario si aplica (ej: Alojamiento, Cursos e idiomas, Visas, etc.)"],
  "providerActivities": ["Actividad económica correspondiente (o [] si ninguna aplica)"],
  "providerTypes": ["Tipo de entidad correspondiente (o [] si ninguno aplica)"],
  "providerModalities": ["Atención presencial (o las modalidades que apliquen)"],
  "languages": ["Español"]
}`;

  const omitUnifiedTitleName = checkPromptOmitEntityName(titlePrompt);

  const userPrompt = `=== DIRECTIVAS EDITORIALES DEL ADMINISTRADOR (MÁXIMA PRIORIDAD) ===
1. DIRECTIVA PARA EL TÍTULO:
"${titlePrompt || "Crear un título claro, comercial, atractivo y representativo que presente al establecimiento y su propuesta principal."}"
${omitUnifiedTitleName ? "\n--> REGLA CRÍTICA OBLIGATORIA: El administrador ha exigido que el título NO contenga el nombre de la institución. ESTÁ TERMINANTEMENTE PROHIBIDO poner '" + entityName + "' en el título; genera únicamente el eslogan publicitario o titular comercial de alto impacto.\n" : ""}
${titlePrompt ? "\n--> REGLA OBLIGATORIA: Redacta un titular publicitario y comercial nuevo acorde a esta directiva. ESTÁ TOTALMENTE PROHIBIDO copiar textualmente el 'Título original de la web' o devolver solo el nombre.\n" : ""}
2. DIRECTIVA PARA LA DESCRIPCIÓN PRINCIPAL (MÁXIMA PRIORIDAD EDITORIAL):
"${descPrompt || "Escribir una descripción profesional en párrafos HTML <p> explicando qué ofrece, su alcance y vías oficiales."}"
${descPrompt ? "\n--> REGLA CRÍTICA OBLIGATORIA: El administrador ha establecido esta directiva para la descripción. Cumple al 100% el estilo, formato, estructura, vocabulario y contenido solicitado sin plantillas ni fórmulas rígidas.\n" : ""}
${customBlocksDirective}

=== DATOS REALES DE REFERENCIA DEL SITIO WEB ===
- URL: "${context.url}"
- Nombre preliminar detectado: "${entityName}"
- Título original de la web: "${context.rawPageTitle || entityName}"
- Meta descripción de la web: "${context.metaDescription || "N/A"}"
- Ubicación principal detectada: "${locationText || "No informada"}"
- Ciudades y provincias adicionales detectadas: "${(context.additionalCities || []).join(", ") || "Ninguna adicional identificada"}"
- Direcciones físicas detectadas en el sitio: "${(context.additionalAddresses || []).slice(0, 15).join(" | ") || (context.address || "No informada")}"
${context.sedesContext ? `- Sedes y campus detectados en el sitio: "${context.sedesContext.slice(0, 1500)}"\n` : ""}- Google Maps (Sede Principal): Calificación verificada: "${context.rating && context.rating !== "0" ? context.rating : "No disponible"}" | Reseñas verificadas: "${context.reviewCount && context.reviewCount !== "0" ? context.reviewCount : "No disponible"}" | Link: "${context.commentsUrl || "N/A"}"
- Encabezados principales del sitio: ${(context.headings || []).slice(0, 30).join(" | ") || "N/A"}
- Servicios detectados: ${(context.servicesList || []).slice(0, 20).join(" | ") || "N/A"}
- Párrafos y contenido extraído de la web:
${(context.paragraphs || []).slice(0, 18).join("\n\n") || (context.mainText?.slice(0, 5500) || "N/A")}
- Texto completo adicional de referencia:
${(context.mainText || "").slice(0, 4500)}

${taxonomySectionPrompt}

GENERA EL OBJETO JSON COMPLETO CUMPLIENDO ESTRICTAMENTE TODAS LAS DIRECTIVAS EDITORIALES DEL ADMINISTRADOR Y LA CLASIFICACIÓN TAXONÓMICA EXACTA (SELECCIONANDO MÁS DE UNA OPCIÓN EN CADA SECCIÓN SI CORRESPONDE A LA WEB).`;

  console.log(`\n[AI-AGENT-DEBUG: UnifiedPublicationAgent] URL: ${context.url}`);
  console.log(`- Title Prompt: "${titlePrompt || "(estándar)"}"`);
  console.log(`- Desc Prompt: "${descPrompt || "(estándar)"}"`);
  console.log(`- Custom Blocks: ${customBlocksList.length}`);

  try {
    const [unifiedCall, dedicatedDescRes] = await Promise.all([
      executeModelCall(
        systemPrompt,
        userPrompt,
        context.apiKey,
        context.provider || "auto",
        8192
      ),
      descPrompt
        ? runDescriptionAgent(context, descPrompt).catch((e) => {
            console.warn("[UnifiedPublicationAgent] Dedicated description agent warning:", e?.message);
            return null;
          })
        : Promise.resolve(null),
    ]);
    const { rawText, providerUsed } = unifiedCall;

    const parsed = extractJson(rawText);
    if (!parsed) {
      throw new Error("No se pudo parsear el JSON de la respuesta unificada.");
    }

    // 1. TÍTULO
    let rawTitle = String(parsed.title || parsed.titleI18n?.es || parsed.titulo || "").trim();
    rawTitle = rawTitle.replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre)[\s"']*:\s*"?/i, "").replace(/["'\s,:{}]+$/, "").trim();
    if (/^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(rawTitle)) {
      rawTitle = "";
    }
    let cleanTitle = cleanTitleString(rawTitle);

    // Si el usuario dio un prompt de título pero el modelo devolvió textualmente el título crudo de la web o el nombre:
    const rawWebTitle = cleanTitleString(context.rawPageTitle || "");
    const isModelEcho = Boolean(
      isEchoingAdminPrompt(cleanTitle, titlePrompt) ||
      titlePrompt &&
      (!cleanTitle ||
       cleanTitle.includes("|") ||
       (rawWebTitle &&
        (cleanTitle.toLowerCase() === rawWebTitle.toLowerCase() ||
         cleanTitle.toLowerCase() === entityName.toLowerCase() ||
         cleanTitle.toLowerCase() === cleanPublisher.toLowerCase())))
    );

    if (isModelEcho) {
      console.log(`[UnifiedPublicationAgent] El modelo unificado devolvió el título web crudo o vacío (${cleanTitle}). Invocando Agente de Título dedicado con prompt: "${titlePrompt}"`);
      try {
        const dedicatedTitleRes = await runTitleAgent(context, titlePrompt);
        if (dedicatedTitleRes?.success && dedicatedTitleRes.data?.title) {
          cleanTitle = dedicatedTitleRes.data.title;
        }
      } catch (err: any) {
        console.warn(`[UnifiedPublicationAgent] Fallback a runTitleAgent falló:`, err?.message);
      }
    }

    if (titlePrompt) {
      const isBare = cleanTitle.trim().toLowerCase() === entityName.toLowerCase() || cleanTitle.trim().toLowerCase() === cleanPublisher.toLowerCase();
      if (omitUnifiedTitleName) {
        cleanTitle = cleanTitleOmitEntity(cleanTitle, entityName, cleanPublisher);
        if (!cleanTitle || cleanTitle.length < 8) {
          cleanTitle = synthesizeMarketingTitle(entityName, context, titlePrompt);
        }
      } else if (!cleanTitle || isBare) {
        cleanTitle = synthesizeMarketingTitle(entityName, context, titlePrompt);
      }
      cleanTitle = enforceTitleConstraints(cleanTitle, titlePrompt);
    } else if (!cleanTitle) {
      cleanTitle = entityName;
    }
    const titleI18n: I18nRecord = {
      es: cleanTitle,
      en: "",
      pt: "",
      it: "",
    };

    // 2. DESCRIPCIÓN PRINCIPAL
    let rawDesc =
      (dedicatedDescRes?.success && dedicatedDescRes.data?.description
        ? dedicatedDescRes.data.description
        : String((typeof parsed.description === "object" ? parsed.description?.contenido : parsed.description) || parsed.descriptionI18n?.es || parsed.descripcion || parsed.contenido || "")
      ).trim();
    if (!rawDesc || /^sin[\s_-]*datos$/i.test(rawDesc.replace(/<[^>]+>/g, "").trim()) || parsed.description?.estado === "sin_datos") {
      throw new Error("SIN_DATOS_DESCRIPTION");
    }
    if (!rawDesc.includes("<p>") && rawDesc) {
      rawDesc = rawDesc
        .split(/\n\s*\n+/)
        .map((p: string) => p.trim())
        .filter(Boolean)
        .map((p: string) => `<p>${p}</p>`)
        .join("\n");
    }
    if (!rawDesc || rawDesc.length < 10) {
      throw new Error("Descripción unificada vacía o inválida.");
    }
    rawDesc = sanitizeAiHtml(rawDesc);
    if (descPrompt && isEchoingAdminPrompt(rawDesc, descPrompt)) {
      try {
        const retryDesc = await runDescriptionAgent(context, descPrompt);
        if (retryDesc?.success && retryDesc.data?.description && !isEchoingAdminPrompt(retryDesc.data.description, descPrompt)) {
          rawDesc = sanitizeAiHtml(retryDesc.data.description);
        }
      } catch {}
    }
    if (descPrompt && rawDesc) {
      rawDesc = enforceDescriptionParagraphCount(rawDesc, descPrompt);
      rawDesc = enforceParagraphWordLimit(rawDesc, descPrompt);
      rawDesc = applyPromptColorStyles(rawDesc, descPrompt);
    }
    rawDesc = sanitizeAiHtml(rawDesc);
    const descriptionI18n: I18nRecord = {
      es: rawDesc,
      en: "",
      pt: "",
      it: "",
    };

    // 3. BLOQUES PERSONALIZADOS
    const extraDescriptions: ExtraDescriptionBlock[] = [];
    const parsedBlocks = Array.isArray(parsed.customBlocks) ? parsed.customBlocks : [];

    for (let i = 0; i < customBlocksList.length; i++) {
      const cb = customBlocksList[i];
      const bTitle = cleanGenericBlockTitle(cb.title, cb.prompt);
      const normBTitle = bTitle.toLowerCase().trim();

      // Encontrar por coincidencia de título exacta o inclusiva; evitar pisar con bloques dispares
      const matched =
        parsedBlocks.find((pb: any) => {
          if (!pb || typeof pb.title !== "string") return false;
          const normPb = pb.title.toLowerCase().trim();
          return normPb === normBTitle || normPb.includes(normBTitle) || normBTitle.includes(normPb);
        }) || (parsedBlocks.length === customBlocksList.length ? parsedBlocks[i] : undefined);

      let bodyHtml = String(matched?.body || matched?.contenido || matched?.description || "").trim();
      if (!bodyHtml.includes("<p>") && bodyHtml) {
        bodyHtml = bodyHtml
          .split(/\n\s*\n+/)
          .map((p: string) => p.trim())
          .filter(Boolean)
          .map((p: string) => `<p>${p}</p>`)
          .join("\n");
      }

      const plainBodyLen = bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
      const bodySectionCount = (bodyHtml.match(/<(?:p|h[2-6]|li)\b/gi) || []).length;
      const promptLen = (cb.prompt || "").trim().length;
      const looksAbbreviatedForDetailedPrompt =
        promptLen >= 140 && (plainBodyLen < 500 || bodySectionCount <= 2);

      bodyHtml = sanitizeAiHtml(bodyHtml);
      const isPromptEchoedBlock = Boolean(cb.prompt && isEchoingAdminPrompt(bodyHtml, cb.prompt));
      const isSinDatosBody = isPromptEchoedBlock || !bodyHtml || bodyHtml.length < 20 || /sin[-_\s]*datos/i.test(bodyHtml) || bodyHtml === "SIN_DATOS";
      if (isSinDatosBody || looksAbbreviatedForDetailedPrompt) {
        console.log(`[UnifiedPublicationAgent] Bloque personalizado "${bTitle}" ${isSinDatosBody ? "sin datos" : `parece recortado (${plainBodyLen} chars, ${bodySectionCount} bloques)`}. Invocando CustomBlockAgent dedicado...`);
        try {
          const indiv = await runCustomBlockAgent(
            {
              ...context,
              mainDescription: rawDesc,
              previousBlocks: extraDescriptions,
            },
            cb.title,
            cb.prompt
          );
          const indivBody = indiv?.body?.trim() || "";
          const indivPlainLen = indivBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
          if (indivBody.length >= 20 && (isSinDatosBody || indivPlainLen > plainBodyLen)) {
            bodyHtml = indivBody;
          }
        } catch (indivErr: any) {
          console.warn(`[UnifiedPublicationAgent] Error en fallback dedicado para "${bTitle}":`, indivErr?.message);
        }
      }

      const stillSinDatos = !bodyHtml || bodyHtml.length < 20 || /sin[-_\s]*datos/i.test(bodyHtml) || bodyHtml === "SIN_DATOS";
      if (stillSinDatos) {
        const candidateParagraphs = (context.paragraphs || []).slice(0, 3).join(" ").trim();
        if (candidateParagraphs && candidateParagraphs.length > 30) {
          bodyHtml = `<p>${candidateParagraphs.slice(0, 400).trim()}</p>`;
        } else {
          bodyHtml = `<p>Información y servicios correspondientes a ${bTitle} proporcionados por ${entityName}.</p>`;
        }
      }

      bodyHtml = enforceFaqCountAndFilter(sanitizeAiHtml(bodyHtml), cb.prompt);
      bodyHtml = sanitizeAiHtml(applyPromptColorStyles(bodyHtml, cb.prompt));

      extraDescriptions.push({
        title: bTitle,
        titleI18n: {
          es: bTitle,
          en: "",
          pt: "",
          it: "",
        },
        body: bodyHtml,
        bodyI18n: {
          es: bodyHtml,
          en: "",
          pt: "",
          it: "",
        },
        visibleInCard: false,
        estado: "ok",
        prompt: cb.prompt,
      });
    }

    // 4. INFORMACIÓN DEL PROVEEDOR
    let pInfo = String(parsed.providerInfo || parsed.providerInfoI18n?.es || "").trim();
    if (!pInfo || pInfo.includes("es un establecimiento y prestador de servicios") || pInfo.length < 20) {
      pInfo = buildRichProviderInfo(entityName, context.city || "", context.country || "", context, rawDesc);
    }
    const providerInfoI18n: I18nRecord = {
      es: pInfo,
      en: "",
      pt: "",
      it: "",
    };

    // 5. TAXONOMÍA (PRESERVANDO SELECCIÓN MÚLTIPLE DE LA IA)
    const rawCats = Array.isArray(parsed.categorySelections) && parsed.categorySelections.length > 0
      ? parsed.categorySelections
      : (parsed.category ? [parsed.category] : []);
    const matchedCats = matchToCatalogPool(rawCats, catPool);

    const rawSubs = Array.isArray(parsed.subcategorySelections) && parsed.subcategorySelections.length > 0
      ? parsed.subcategorySelections
      : (parsed.subcategory ? [parsed.subcategory] : []);
    let matchedSubs = matchToCatalogPool(rawSubs, subPool);

    const rawPrestaciones = [
      ...(Array.isArray(parsed.prestaciones) ? parsed.prestaciones : (parsed.prestaciones ? [parsed.prestaciones] : [])),
      ...rawCats,
    ];
    let finalMatchedPrestaciones = matchToCatalogPool(rawPrestaciones, prestacionesPool);

    const rawActs = Array.isArray(parsed.providerActivities) && parsed.providerActivities.length > 0
      ? parsed.providerActivities
      : (parsed.providerActivity ? [parsed.providerActivity] : []);
    const matchedActs = matchToCatalogPool(rawActs, activitiesPool);

    const rawTypes = Array.isArray(parsed.providerTypes) && parsed.providerTypes.length > 0
      ? parsed.providerTypes
      : (parsed.providerType ? [parsed.providerType] : []);
    const matchedTypes = matchToCatalogPool(rawTypes, typesPool);

    const rawMods = Array.isArray(parsed.providerModalities) && parsed.providerModalities.length > 0
      ? parsed.providerModalities
      : (parsed.providerModality ? [parsed.providerModality] : []);
    const matchedModalities = matchToCatalogPool(rawMods, modalitiesPool);

    const rawLangs = Array.isArray(parsed.languages) && parsed.languages.length > 0
      ? parsed.languages
      : (typeof parsed.languages === "string" ? parsed.languages.split(",").map((s: string) => s.trim()) : ["Español"]);
    const matchedLanguages = matchToCatalogPool(rawLangs, languagesPool);

    let finalMatchedCats = [...matchedCats];
    let finalMatchedActs = [...matchedActs];
    let finalMatchedTypes = [...matchedTypes];
    let finalMatchedLangs = [...matchedLanguages];

    // Sanity negative checks: Prevent absurd hallucinations on non-matching sectors
    const fullTextNorm = `${context.rawPageTitle || ""} ${context.headings?.join(" ") || ""} ${context.paragraphs?.join(" ") || ""} ${context.mainText || ""}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    const identityHeaderNorm = `${context.rawPageTitle || ""} ${context.publisherName || ""} ${context.url || ""} ${(context.headings || []).slice(0, 6).join(" ")}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    const isTourismOrLodging =
      /\b(hotel|hostel|apart\s*hotel|posada|cabanas|alojamiento|hospedaje|resort|boutique\s+hotel|habitaciones|suites|huespedes|check-in|check-out)\b/i.test(identityHeaderNorm) ||
      /\b(hotel|hostel|alojamiento|hospedaje|posada|resort)\b/i.test(context.url || "");

    const isCoworkingOrWorkspace =
      /\b(coworking|espacios?\s+de\s+trabajo|oficinas?\s+privadas?|oficina\s+virtual|salas?\s+de\s+reuniones|alquiler\s+de\s+oficinas|escritorio\s+dedicado|centro\s+de\s+negocios|regus|wework|hit\s+cowork|la\s+maquinita|area\s+tres)\b/i.test(fullTextNorm);

    const isSportsOrGym =
      /\b(gimnasio|gym|fitness|crossfit|calistenia|musculacion|entrenamiento\s+funcional|complejo\s+deportivo|polideportivo|club\s+deportivo|natatorio|pileta\s+climatizada|artes\s+marciales|boxeo|padel|paddle|tenis|futbol|hockey|rugby|basket|baloncesto|voleibol|atletismo|deporte|deportes|deportivo|deportiva|acondicionamiento\s+fisico)\b/i.test(fullTextNorm) ||
      /\b(gimnasio|gym|fitness|deporte|deportes|deportivo|polideportivo)\b/i.test(context.url || "");

    if (isTourismOrLodging) {
      const tourismAct = activitiesPool.find((a) => /hosteler|alojamiento|turism/i.test(a));
      if (tourismAct && !finalMatchedActs.includes(tourismAct)) {
        finalMatchedActs = [tourismAct, ...finalMatchedActs];
      }
      const alojPrest = prestacionesPool.find((p) => /alojamiento|hospedaje/i.test(p));
      if (alojPrest && !finalMatchedPrestaciones.includes(alojPrest)) {
        finalMatchedPrestaciones = [alojPrest, ...finalMatchedPrestaciones];
      }
      if (/\b(desayuno|restaurante|gastronomi|comedor|bar|buffet)\b/i.test(fullTextNorm)) {
        const foodPrest = prestacionesPool.find((p) => /alimentaci|gastronom|supermercado/i.test(p));
        if (foodPrest && !finalMatchedPrestaciones.includes(foodPrest)) {
          finalMatchedPrestaciones.push(foodPrest);
        }
      }
    }

    const agriMatches = fullTextNorm.match(/\b(agronom\w*|agropecu\w*|ganader\w*|cultivos?|cosechas?|semillas?|pesquer\w*|piscicultur\w*|vitivinicol\w*)\b/gi) || [];
    const isActuallyAgri =
      /\b(agricult\w*|agronom\w*|agropecu\w*|ganader\w*|pesquer\w*)\b/i.test(identityHeaderNorm) ||
      new Set(agriMatches.map((m) => m.toLowerCase())).size >= 2;
    if (!isActuallyAgri) {
      finalMatchedActs = finalMatchedActs.filter((a) => !/agricultura|ganader|pesca/i.test(a));
      finalMatchedCats = finalMatchedCats.filter((c) => !/agricult|agronom|agropecu|ganader|pesca/i.test(c));
      matchedSubs = matchedSubs.filter((s) => !/agricult|agronom|agropecu|ganader|pesca/i.test(s));
    }

    const isActuallyMigration = /\b(visas?|migratori|migraci[oó]n|residencia\s*legal|ciudadan[ií]a\s*legal|tr[aá]mites?\s*consulares?)\b/i.test(fullTextNorm);
    if (!isActuallyMigration) {
      finalMatchedCats = finalMatchedCats.filter((c) => !/visa|migra|residencia\s*y\s*ciudadan/i.test(c));
      matchedSubs = matchedSubs.filter((s) => !/visa|migra|residencia\s*y\s*ciudadan/i.test(s));
    }

    const hasExplicitHealthIdentity =
      !isTourismOrLodging &&
      (/\b(hospital|clinica|sanatorio|policlinico|centro\s+medico|consultorios?\s+medicos?|instituto\s+medico|maternidad|obra\s+social|prepaga|medicina\s+prepaga|centro\s+de\s+salud|ministerio\s+de\s+salud|secretaria\s+de\s+salud|odontologia|centro\s+odontologico|farmacia|laboratorio\s+de\s+analisis|osep|ioma|pami|osde|swiss\s+medical|galeno|medife)\b/i.test(identityHeaderNorm) ||
      /osep|hospital|clinica|sanatorio/i.test(context.url || ""));

    const isEducationalEntity =
      !hasExplicitHealthIdentity &&
      !isTourismOrLodging &&
      !isCoworkingOrWorkspace &&
      !isSportsOrGym &&
      (/\b(universidad|instituto superior|colegio|facultad|instituto universitario|escuela)\b/i.test(
        `${context.rawPageTitle || ""} ${context.url || ""}`
      ) ||
      (/\b(carreras? universitarias?|licenciaturas?|tecnicaturas?|alumnos?|estudiantes?|matricula academica|campus universitario)\b/i.test(fullTextNorm) &&
       !/\b(hospital|clinica|sanatorio|policlinico)\b/i.test(`${context.rawPageTitle || ""} ${context.url || ""}`)));

    if (isEducationalEntity) {
      finalMatchedActs = finalMatchedActs.filter((a) => !/salud|asistencia\s*social|medic|hosteler|turism|agricult|ganader/i.test(a));
      const eduAct = activitiesPool.find((a) => /educaci|formaci|ensenan/i.test(a));
      if (eduAct && !finalMatchedActs.includes(eduAct)) {
        finalMatchedActs = [eduAct, ...finalMatchedActs];
      }
      if (eduAct && finalMatchedActs.length === 0) {
        finalMatchedActs = [eduAct];
      }
      const eduPrest = prestacionesPool.find((p) => /cursos?\s+e\s+idiomas|educaci|formaci/i.test(p));
      if (eduPrest && !finalMatchedPrestaciones.includes(eduPrest)) {
        finalMatchedPrestaciones.push(eduPrest);
      }
    }

    const clinicalMatches = fullTextNorm.match(/\b(atencion\s+medica|guardia\s+medica|especialidades\s+medicas|turnos\s+medicos|historia\s+clinica|internacion|consultorios\s+externos|prestaciones\s+medicas|cartilla\s+medica|cuerpo\s+medico)\b/gi) || [];
    const isHealthEntity =
      hasExplicitHealthIdentity ||
      (!isEducationalEntity &&
       !isTourismOrLodging &&
       !isSportsOrGym &&
       !isCoworkingOrWorkspace &&
       new Set(clinicalMatches.map((m) => m.toLowerCase())).size >= 2);

    if (isHealthEntity) {
      // 1. A hospital's activity is strictly health; never include education
      finalMatchedActs = finalMatchedActs.filter((a) => !/educaci|formaci|ensenan/i.test(a));
      const healthAct = activitiesPool.find((a) => /salud|asistencia|social|medic/i.test(a));
      if (healthAct) {
        finalMatchedActs = [healthAct];
      }
      // 2. A hospital is NOT a course academy or job convocatoria. Only filter out conflicting educational/migration/agriculture categories, preserving all multi-block categories (perfil, requisitos, tipo de propuesta, etc.)
      finalMatchedCats = finalMatchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/educaci|carrera\s*universitaria|diplomatura|posgrado|licenciatura|agronom|agropecu|pesca|visas?\b|migratori/i.test(cNorm)) {
          return false;
        }
        return true;
      });
      matchedSubs = matchedSubs.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/educaci|carrera\s*universitaria|diplomatura|posgrado|licenciatura|agronom|agropecu|pesca|visas?\b|migratori/i.test(sNorm)) {
          return false;
        }
        return true;
      });
    } else {
      // Negative health guardrail: Non-health websites (e.g., sports saying "cuidamos tu salud", coworking like Regus, education, etc.) must NEVER receive health/medical activities or categories
      finalMatchedActs = finalMatchedActs.filter((a) => !/salud|asistencia\s*social|medicin|sanitari|hospital/i.test(a));
      finalMatchedCats = finalMatchedCats.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(cNorm);
      });
      matchedSubs = matchedSubs.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(sNorm);
      });
    }

    if (isCoworkingOrWorkspace) {
      finalMatchedActs = finalMatchedActs.filter((a) => !/salud|asistencia\s*social|educaci|formaci|ensenan|agricult|ganader|pesca|medio|cultura|entretenimiento|deporte/i.test(a));
    }

    // Mutual exclusivity for providerTypes: An entity cannot be both public and private!
    const isPublicGov =
      /\b(\.gov|\.gob|\.mil)\b/i.test(context.url || "") ||
      /\b(uncuyo|uba|unlp|unc|utn|unr|universidad nacional|hospital publico|hospital nacional|hospital universitario|organismo publico|ministerio|gobierno|estatal|comuna|municipalidad)\b/i.test(fullTextNorm);

    if (isPublicGov) {
      finalMatchedTypes = finalMatchedTypes.filter((t) => !/privad|empresa/i.test(t));
    } else {
      finalMatchedTypes = finalMatchedTypes.filter((t) => !/p[uú]blic|estatal|gobiern|municipal/i.test(t));
    }
    if (finalMatchedTypes.length === 0 && typesPool.length > 0) {
      const fallback = isPublicGov
        ? typesPool.find((t) => /p[uú]blico|estatal/i.test(t))
        : typesPool.find((t) => /privada|empresa/i.test(t));
      if (fallback) finalMatchedTypes = [fallback];
    }
    if (finalMatchedTypes.length > 1) {
      finalMatchedTypes = [finalMatchedTypes[0]];
    }

    let finalMatchedModalities = [...matchedModalities];
    if (isHealthEntity || isTourismOrLodging) {
      const hasTelemedicine = isHealthEntity && /\b(telemedicina|teleconsulta|consulta\s+virtual|videoconsulta|atenci[oó]n\s+(?:m[eé]dica\s+)?virtual)\b/i.test(fullTextNorm);
      if (!hasTelemedicine) {
        finalMatchedModalities = finalMatchedModalities.filter((m) => !/online|virtual|remoto|distancia/i.test(m));
        if (finalMatchedModalities.length === 0 && modalitiesPool.length > 0) {
          const pres = modalitiesPool.find((m) => /presencial/i.test(m));
          if (pres) finalMatchedModalities = [pres];
        }
      }
    }

    if (finalMatchedLangs.length === 0) {
      finalMatchedLangs = ["Español"];
    }

    const taxonomyData: TaxonomyAgentData = {
      category: finalMatchedCats[0] || "",
      subcategory: matchedSubs[0] || "",
      categorySelections: finalMatchedCats,
      subcategorySelections: matchedSubs,
      providerActivities: finalMatchedActs,
      providerTypes: finalMatchedTypes,
      providerModalities: finalMatchedModalities,
      prestaciones: finalMatchedPrestaciones,
      languages: finalMatchedLangs.length ? finalMatchedLangs : ["Español"],
    };

    let detectedFoundingYear = parsed.detectedFoundingYear ? String(parsed.detectedFoundingYear).trim() : "0";
    if (detectedFoundingYear && detectedFoundingYear !== "0") {
      const yrNum = parseInt(detectedFoundingYear, 10);
      const currYr = new Date().getFullYear();
      if (isNaN(yrNum) || yrNum < 1600 || yrNum > currYr - 1 || yrNum === 2010 || yrNum === 2015) {
        detectedFoundingYear = "0";
      } else {
        detectedFoundingYear = String(yrNum);
      }
    } else {
      detectedFoundingYear = "0";
    }

    let detectedRating = (context.rating && context.rating !== "0")
      ? context.rating
      : (parsed.detectedRating ? String(parsed.detectedRating).trim() : undefined);
    if (detectedRating && !isNaN(parseFloat(detectedRating))) {
      const rNum = parseFloat(detectedRating);
      if (rNum >= 1 && rNum <= 5) detectedRating = rNum.toFixed(1);
      else if (rNum === 0) detectedRating = "0";
    }

    let detectedReviewCount = (context.reviewCount && context.reviewCount !== "0")
      ? context.reviewCount
      : (parsed.detectedReviewCount ? String(parsed.detectedReviewCount).replace(/[^0-9]/g, "").trim() : undefined);
    let detectedCommentsUrl = context.commentsUrl || (parsed.detectedCommentsUrl ? String(parsed.detectedCommentsUrl).trim() : undefined);

    const parsedHqLocations: Array<{ country: string; city: string; address?: string; mapUrl: string }> = [];
    if (Array.isArray(parsed.headquarterLocations)) {
      for (const rawLoc of parsed.headquarterLocations) {
        if (!rawLoc || typeof rawLoc !== "object") continue;
        const locCity = cleanTitleString(String(rawLoc.city || "").trim());
        const locCountry = cleanTitleString(String(rawLoc.country || context.country || "Argentina").trim());
        const locAddr = cleanTitleString(String(rawLoc.address || "").trim());
        if (!locCity && !locAddr) continue;

        // If this additional location's city matches the street name of an earlier location (e.g. "Rosario" when primary is "Rosario de Santa Fe 231"), skip it!
        if (parsedHqLocations.length > 0) {
          const firstAddr = parsedHqLocations[0].address || context.address || "";
          if (firstAddr && new RegExp(`\\b${escapeRegExp(locCity)}\\b`, "i").test(firstAddr)) {
            if (!locAddr || new RegExp(`\\b${escapeRegExp(locCity)}\\b`, "i").test(locAddr)) {
              continue;
            }
          }
        }

        let locMapUrl = String(rawLoc.mapUrl || "").trim();
        const isVerifiedDirectMap = Boolean(context.commentsUrl && /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps\/place|\S*[?&]cid=)/i.test(context.commentsUrl));
        const isGenericSearch = /^https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\/search/i.test(locMapUrl);
        const hasJunkInUrl = /lead%20enviado|origen%20de%20lead|calendario%20acad|\bcbi\b/i.test(locMapUrl);

        if (parsedHqLocations.length === 0 && isVerifiedDirectMap) {
          locMapUrl = context.commentsUrl!;
        } else if (!locMapUrl || !locMapUrl.startsWith("http") || hasJunkInUrl || (isGenericSearch && !locMapUrl.toLowerCase().includes(encodeURIComponent(cleanPublisher.slice(0, 6).toLowerCase())))) {
          const qParts = [cleanPublisher, locAddr, locCity, locCountry].filter(Boolean);
          locMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(qParts.join(", "))}`;
        }
        parsedHqLocations.push({
          country: locCountry || "Argentina",
          city: locCity || context.city || "Buenos Aires",
          address: locAddr || undefined,
          mapUrl: locMapUrl,
        });
      }
    }

    return {
      success: true,
      data: {
        title: cleanTitle,
        titleI18n,
        description: rawDesc,
        descriptionI18n,
        extraDescriptions,
        providerInfo: pInfo,
        providerInfoI18n,
        activityCity: String(parsed.activityCity || "").trim(),
        activityCountry: String(parsed.activityCountry || "").trim(),
        applicationDeadline: String(parsed.applicationDeadline || "").trim(),
        offerPrice: /\d/.test(String(parsed.offerPrice || "")) ? String(parsed.offerPrice).trim() : "Precio a convenir",
        offerCurrency: /\d/.test(String(parsed.offerPrice || "")) ? String(parsed.offerCurrency || "").trim() : "",
        offerPricePeriod: (() => {
          if (!/\d/.test(String(parsed.offerPrice || ""))) return "";
          const rawPeriod = String(parsed.offerPricePeriod || parsed.pricePeriod || "").trim().toLowerCase();
          if (["one_time", "hour", "day", "week", "month", "year"].includes(rawPeriod)) return rawPeriod;
          if (/mes|mensual|month/.test(rawPeriod)) return "month";
          if (/a[ñn]o|anual|year/.test(rawPeriod)) return "year";
          if (/semana|semanal|week/.test(rawPeriod)) return "week";
          if (/d[ií]a|diario|day/.test(rawPeriod)) return "day";
          if (/hora|hour/.test(rawPeriod)) return "hour";
          if (/[uú]nico|one|total|tr[aá]mite/.test(rawPeriod)) return "one_time";
          return "";
        })(),
        ...(() => {
          const rawRecMode = String(parsed.receivingCountriesMode || "").trim().toLowerCase();
          const recList = Array.isArray(parsed.receivingCountries)
            ? parsed.receivingCountries.map((c: any) => String(c || "").trim()).filter(Boolean)
            : [];
          const mode: "all" | "only" | "except" =
            (rawRecMode === "only" || rawRecMode === "except") && recList.length > 0
              ? rawRecMode
              : "all";
          return {
            receivingCountriesMode: mode,
            receivingCountries: mode === "all" ? [] : recList,
          };
        })(),
        detectedPublisherName: cleanTitleString(String(parsed.detectedPublisherName || "").trim()) || undefined,
        detectedAddress: cleanTitleString(String(parsed.detectedAddress || "").trim()) || undefined,
        detectedCity: cleanTitleString(String(parsed.city || "").trim()) || undefined,
        detectedCountry: cleanTitleString(String(parsed.country || "").trim()) || undefined,
        detectedRating,
        detectedReviewCount,
        detectedFoundingYear,
        detectedCommentsUrl,
        headquarterLocations: parsedHqLocations.length > 0 ? parsedHqLocations : undefined,
        taxonomyData,
        providerUsed,
      },
      estado: "ok",
      evidencias: [entityName],
      providerUsed,
    };
  } catch (err: any) {
    console.warn(`[AI-AGENT-DEBUG: UnifiedPublicationAgent] ERROR: ${err.message}`);
    return {
      success: false,
      data: null,
      estado: "sin_datos",
      evidencias: [],
      providerUsed: "none",
      error: `Error en agente unificado: ${err.message}`,
    };
  }
}

