import { fold, squash } from './fold';

export const PARTICLES = new Set([
  'de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'e', 'san', 'santa',
]);

/**
 * Nombres y apellidos que también son palabras corrientes o términos clínicos
 * («Dolores», «Luz», «Hierro», «Moreno»…). Sueltos no se sustituyen, porque
 * romperían el texto clínico; sí cuando van junto a otra parte del nombre o
 * detrás de un tratamiento («Sr.», «Dra.»).
 */
export const AMBIGUOUS = new Set(
  [
    // nombres
    'dolores', 'luz', 'paz', 'rosario', 'pilar', 'mercedes', 'consuelo', 'soledad', 'esperanza', 'remedios',
    'socorro', 'amparo', 'victoria', 'cruz', 'rocio', 'concepcion', 'asuncion', 'encarnacion', 'gracia',
    'angeles', 'nieves', 'reyes', 'salud', 'sol', 'rosa', 'blanca', 'aurora', 'estrella', 'alba', 'flor',
    'milagros', 'purificacion', 'inmaculada', 'fe', 'caridad', 'gloria', 'angel', 'jesus', 'mar', 'paloma',
    'ventura', 'felicidad', 'olvido', 'natividad', 'piedad', 'trinidad', 'patrocinio',
    'leal', 'primitivo', 'modesto', 'severo', 'feliz', 'clemente', 'justo', 'prudencio',
    // apellidos que son palabras corrientes
    'blanco', 'moreno', 'rubio', 'calvo', 'delgado', 'bueno', 'prieto', 'sierra', 'vega', 'campos', 'iglesias',
    'castillo', 'cano', 'mora', 'pastor', 'santos', 'leon', 'lozano', 'crespo', 'puerto', 'rey',
    'salas', 'fuentes', 'rios', 'montes', 'pena', 'rojo', 'moral', 'duque', 'conde', 'marques', 'valle',
    'llano', 'pozo', 'arroyo', 'hierro', 'calle', 'plaza', 'toro', 'nieto', 'pardo', 'roca', 'serrano',
    'palacios', 'herrero', 'caballero', 'guerra', 'prado', 'franco', 'bravo', 'gallego', 'redondo', 'cuesta',
    'lobo', 'cordero', 'pinto', 'bermejo', 'manzano', 'romero', 'mesa', 'barrios', 'cortes', 'robles', 'pino',
    'ramos', 'salvador', 'vera', 'alegre', 'bello', 'oliva', 'paredes', 'luna', 'macho', 'torres', 'medina',
    'soto', 'parra', 'cabeza', 'pecho', 'espinosa', 'espinoso', 'cuerpo', 'cuello', 'brazo', 'pie',
    // términos clínicos con forma de apellido
    'murphy', 'blumberg', 'bentall', 'schmorl', 'simpson', 'hatle', 'coanda', 'barthel', 'his', 'doppler',
    'sorin', 'biotronik', 'parkinson', 'alzheimer', 'crohn', 'graves', 'addison', 'cushing',
  ].map(fold),
);

export interface NameParts {
  given: string[];
  surnames: string[];
}

/** «APELLIDO1 APELLIDO2, NOMBRE» o «Nombre Apellido1 Apellido2». */
export function parseName(value: string): NameParts {
  const s = squash(value.replace(/^(dra?|sra?|srta|dña|dª|don|doña)\.?\s+/i, '')).replace(/[.;]+$/, '');
  if (s.includes(',')) {
    const [left, ...rest] = s.split(',');
    return { surnames: words(left ?? ''), given: words(rest.join(' ')) };
  }
  const w = words(s);
  // Sin coma: nombre(s) seguido(s) de dos apellidos, como en «Ana María Ruiz Soto».
  if (w.length >= 3) return { given: w.slice(0, w.length - 2), surnames: w.slice(-2) };
  if (w.length === 2) return { given: w.slice(0, 1), surnames: w.slice(1) };
  return { given: w, surnames: [] };
}

function words(s: string): string[] {
  return squash(s).split(/\s+/).filter(Boolean);
}

export interface NamePatterns {
  /** Secuencias de dos o más palabras: se buscan sin distinguir mayúsculas. */
  phrases: string[][];
  /** Palabras sueltas: solo si empiezan por mayúscula en el texto. */
  tokens: string[];
}

export function namePatterns(value: string): NamePatterns {
  const { given, surnames } = parseName(value);
  const clean = (ws: string[]) => ws.filter(w => w.length > 0);
  const g = clean(given);
  const s = clean(surnames);
  const phrases: string[][] = [];
  const add = (ws: string[]) => {
    const sig = ws.filter(w => !PARTICLES.has(fold(w)));
    if (sig.length >= 2) phrases.push(ws);
  };
  add([...s, ...g]);
  add([...g, ...s]);
  add(s);
  add(g);
  if (g.length && s.length) {
    add([...g, s[0]!]);
    add([g[0]!, ...s]);
    add([g[0]!, s[0]!]);
  }
  const tokens: string[] = [];
  for (const w of [...s, ...g]) {
    const f = fold(w).replace(/[.'’]/g, '');
    if (f.length < 3 || PARTICLES.has(f) || AMBIGUOUS.has(f)) continue;
    tokens.push(w.replace(/[.]/g, ''));
  }
  return { phrases: dedupe(phrases), tokens: [...new Set(tokens)] };
}

function dedupe(list: string[][]): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const p of list) {
    const k = p.map(fold).join(' ');
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  // Las más largas primero, para que ganen al resolver solapamientos.
  return out.sort((a, b) => b.length - a.length);
}
