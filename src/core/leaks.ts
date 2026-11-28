import { escapeRegExp, fold, isUpperLetter, squash } from './fold';
import { namePatterns } from './names';
import type { Category, Entity } from './types';

const PERSON = new Set<Category>(['PACIENTE', 'MEDICO', 'PERSONA']);

/**
 * Control final: busca en el resultado cualquier valor sensible detectado.
 * Devuelve las categorías que aparecen (nunca los valores).
 */
export function findLeaks(output: string, entities: Entity[]): Category[] {
  const folded = fold(output);
  const leaks = new Set<Category>();
  const has = (src: string, caseCheck: boolean) => {
    const re = new RegExp(`(?<![a-z0-9])(?:${src})(?![a-z0-9])`, 'g');
    for (let m = re.exec(folded); m; m = re.exec(folded)) {
      if (!caseCheck || isUpperLetter(output[m.index])) return true;
    }
    return false;
  };
  for (const e of entities) {
    const v = squash(e.value);
    if (PERSON.has(e.category)) {
      const { phrases, tokens } = namePatterns(v);
      const hit =
        phrases.some(p => has(p.map(w => escapeRegExp(fold(w))).join(String.raw`[\s ,]+`), false)) ||
        tokens.some(t => has(escapeRegExp(fold(t)), true));
      if (hit) leaks.add(e.category);
      continue;
    }
    const compact = fold(v).replace(/[\s.\-/]/g, '');
    if (compact.length < 4) continue;
    const src = compact.split('').map(escapeRegExp).join(String.raw`[\s.\-/ ]?`);
    if (has(src, false)) leaks.add(e.category);
  }
  return [...leaks];
}
