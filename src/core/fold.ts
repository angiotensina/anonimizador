/**
 * Plegado de texto para comparar sin mayúsculas ni tildes, conservando la
 * longitud: el carácter i del resultado corresponde al carácter i del
 * original. Así una coincidencia encontrada en el texto plegado se puede
 * sustituir en el texto original con los mismos índices.
 */
/** Variantes tipográficas que Word introduce sola (autocorrección). */
const TYPO: Record<string, string> = {
  '’': "'", '‘': "'", 'ʼ': "'", '´': "'", '`': "'",
  '‐': '-', '\u2011': '-', '‒': '-', '–': '-', '—': '-',
};

export function foldChar(c: string): string {
  if (c.length !== 1) return c;
  const code = c.charCodeAt(0);
  if (code < 0x80) return TYPO[c] ?? c.toLowerCase();
  const typo = TYPO[c];
  if (typo) return typo;
  if (code >= 0xd800 && code <= 0xdfff) return c; // mitad de un par sustituto
  const base = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const candidate = base.length === 1 ? base : c;
  const lower = candidate.toLowerCase();
  return lower.length === 1 ? lower : candidate;
}

export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += foldChar(s.charAt(i));
  return out;
}

/** Letras y dígitos tras plegar (incluye ñ → n, ç → c). */
export function isWordChar(c: string | undefined): boolean {
  if (!c) return false;
  return /[a-z0-9]/.test(foldChar(c));
}

export function isUpperLetter(c: string | undefined): boolean {
  if (!c) return false;
  return c !== c.toLowerCase() && c === c.toUpperCase();
}

/** Escapa un texto para usarlo dentro de una expresión regular. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Colapsa espacios (incluidos tabuladores y espacios duros) y recorta. */
export function squash(s: string): string {
  return s.replace(/[\s\u00a0]+/g, ' ').trim();
}
