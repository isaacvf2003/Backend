// Server-only model selection. Use stable text Flash models, not image/audio/preview models.
const TEXT_FLASH_MODEL = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?(?:-\d{3})?$/i;
export function preferredGeminiModels(configured?: string): string[] {
  const model = (configured || process.env.GEMINI_SEARCH_MODEL || "").trim().replace(/^models\//, "");
  return [...new Set([
    ...(TEXT_FLASH_MODEL.test(model) ? [model] : []),
    "gemini-3.5-flash-lite", "gemini-3.8-flash",
  ])];
}
export async function discoverGeminiFlashModels(key: string, attempted: string[], timeoutMs = 2500, maxModels = 2): Promise<string[]> {
  if (!key || timeoutMs < 100) return [];
  try {
    const result = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", {
      headers: {"x-goog-api-key": key}, signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store", redirect: "error",
    });
    if (!result.ok) return [];
    const data = await result.json();
    const models: string[] = (Array.isArray(data.models) ? data.models : [])
      .filter((m: any) => typeof m?.name === "string" && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m: any) => m.name.replace(/^models\//, ""))
      .filter((name: string) => TEXT_FLASH_MODEL.test(name) && !attempted.includes(name));
    const rank = (name: string) => Number(name.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] || 0);
    return [...new Set(models)].sort((a,b) => rank(b)-rank(a) || Number(b.includes("-lite"))-Number(a.includes("-lite")) || a.localeCompare(b)).slice(0,Math.max(1,Math.min(maxModels,20)));
  } catch { return []; }
}
export async function* geminiModelSequence(key: string, configured?: string, deadline = Infinity): AsyncGenerator<string> {
  const preferred = preferredGeminiModels(configured);
  for (const model of preferred) {
    if (Date.now() >= deadline) return;
    yield model;
  }
  const remaining = Math.min(2500, deadline - Date.now());
  for (const model of await discoverGeminiFlashModels(key, preferred, remaining)) {
    if (Date.now() >= deadline) return;
    yield model;
  }
}
export function geminiResponseText(data: any): string {
  const parts = data?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? parts.filter((p: any) => !p?.thought && typeof p?.text === "string").map((p: any) => p.text).join("") : "";
}
