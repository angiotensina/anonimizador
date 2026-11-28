import { buildPatterns, everyWordCapitalized, isUpperText } from './engine';
import { fold, isUpperLetter } from './fold';
import type { Category, Entity } from './types';

/**
 * Control final: busca en el resultado cualquier valor sensible detectado, con
 * los mismos patrones que la propagación. Se revisa línea a línea, para aplicar
 * las mismas reglas que el motor (p. ej. palabras sueltas en bloques en mayúsculas).
 * Devuelve las categorías que aparecen (nunca los valores).
 */
export function findLeaks(output: string, entities: Entity[]): Category[] {
  const patterns = buildPatterns(entities);
  const leaks = new Set<Category>();
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const folded = fold(line);
    const upper = isUpperText(line);
    for (const p of patterns) {
      if (leaks.has(p.category) || (p.single && upper)) continue;
      p.re.lastIndex = 0;
      for (let m = p.re.exec(folded); m; m = p.re.exec(folded)) {
        if (m[0].length === 0) {
          p.re.lastIndex++;
          continue;
        }
        if (p.caseCheck && !isUpperLetter(line[m.index])) continue;
        if (p.everyWord && !everyWordCapitalized(line.slice(m.index, m.index + m[0].length))) continue;
        leaks.add(p.category);
        break;
      }
    }
  }
  return [...leaks];
}
