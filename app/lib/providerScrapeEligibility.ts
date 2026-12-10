/** Only infer universal passport eligibility from an explicit, unqualified statement. */
export function explicitlyAcceptsAllPassports(source: string): boolean {
  const text = source.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
  const positive = /\b(?:todos los pasaportes|todas las nacionalidades|cualquier nacionalidad|all passports|all nationalities|any nationality|todas as nacionalidades|qualquer nacionalidade|tutte le nazionalita|qualsiasi nazionalita)\b/g;
  for (const match of text.matchAll(positive)) {
    const offset = match.index ?? 0;
    const context = text.slice(Math.max(0,offset-90),Math.min(text.length,offset+match[0].length+90));
    if (!/\b(?:no|not|except|excepto|exceptuando|exclu|salvo|excepc|restric|only|solo|solamente|apenas|exceto|nao|non|tranne|eccetto)\w*/.test(context)) return true;
  }
  return false;
}
