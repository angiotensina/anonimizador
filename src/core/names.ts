import { escapeRegExp, fold, squash } from './fold';

/** Partículas de apellidos y nombres compuestos («de la Fuente», «El Amrani»). */
export const PARTICLES = new Set([
  'de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'e', 'el', 'al', 'di', 'le',
]);

/**
 * Nombres y apellidos que también son palabras corrientes o términos clínicos
 * («Dolores», «Mayo», «Rodilla», «Hierro»…). Sueltos no se sustituyen, porque
 * romperían el texto clínico; sí cuando van junto a otra parte del nombre o
 * detrás de un tratamiento («Sr.», «Dra.»).
 */
export const AMBIGUOUS = new Set(
  [
    // nombres de pila que son palabras
    'dolores', 'luz', 'paz', 'rosario', 'pilar', 'mercedes', 'consuelo', 'soledad', 'esperanza', 'remedios',
    'socorro', 'amparo', 'victoria', 'cruz', 'rocio', 'concepcion', 'asuncion', 'encarnacion', 'gracia',
    'angeles', 'nieves', 'reyes', 'salud', 'sol', 'rosa', 'blanca', 'aurora', 'estrella', 'alba', 'flor',
    'milagros', 'purificacion', 'inmaculada', 'fe', 'caridad', 'gloria', 'angel', 'jesus', 'mar', 'paloma',
    'ventura', 'felicidad', 'olvido', 'natividad', 'piedad', 'trinidad', 'patrocinio', 'begona', 'leal',
    'primitivo', 'modesto', 'severo', 'feliz', 'clemente', 'justo', 'prudencio', 'fortunato', 'bienvenido',
    'consolacion', 'presentacion', 'visitacion', 'resurreccion', 'sagrario', 'montserrat', 'pastora',
    // meses y días
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre',
    'octubre', 'noviembre', 'diciembre', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
    // anatomía y cuerpo
    'cabeza', 'pecho', 'cuerpo', 'cuello', 'brazo', 'brazos', 'pie', 'pies', 'mano', 'manos', 'rodilla', 'codo',
    'hombro', 'espalda', 'pierna', 'cadera', 'tobillo', 'dedo', 'pelo', 'piel', 'sangre', 'hueso', 'huesos',
    'corazon', 'pulmon', 'higado', 'boca', 'ojo', 'ojos', 'nariz', 'oreja', 'cara', 'frente', 'labio', 'diente',
    'lengua', 'garganta', 'vientre', 'costado', 'columna', 'nervio', 'vena', 'arteria', 'espina',
    // apellidos que son palabras corrientes
    'blanco', 'moreno', 'rubio', 'calvo', 'delgado', 'bueno', 'prieto', 'sierra', 'vega', 'campo', 'campos',
    'iglesia', 'iglesias', 'castillo', 'cano', 'mora', 'pastor', 'santos', 'santo', 'leon', 'lozano', 'crespo',
    'puerto', 'rey', 'reina', 'salas', 'sala', 'fuente', 'fuentes', 'rio', 'rios', 'monte', 'montes', 'pena',
    'rojo', 'moral', 'duque', 'conde', 'marques', 'valle', 'llano', 'pozo', 'arroyo', 'hierro', 'calle', 'plaza',
    'toro', 'nieto', 'pardo', 'roca', 'serrano', 'palacio', 'palacios', 'herrero', 'caballero', 'guerra',
    'prado', 'franco', 'bravo', 'gallego', 'redondo', 'cuesta', 'lobo', 'cordero', 'pinto', 'bermejo',
    'manzano', 'romero', 'mesa', 'barrio', 'barrios', 'cortes', 'robles', 'roble', 'pino', 'ramos', 'salvador',
    'vera', 'alegre', 'bello', 'oliva', 'olivo', 'pared', 'paredes', 'luna', 'macho', 'torre', 'torres',
    'medina', 'soto', 'parra', 'espinosa', 'espinoso', 'bajo', 'alto', 'grado', 'planta', 'puerta', 'piso',
    'carrera', 'molino', 'molina', 'puente', 'cueva', 'cuevas', 'casa', 'casas', 'costa', 'playa', 'mar',
    'lago', 'lagos', 'flores', 'huerta', 'granja', 'campillo', 'castro', 'pozuelo', 'centeno', 'trigo',
    'cebada', 'avena', 'cardo', 'rosales', 'naranjo', 'nogal', 'fresno', 'encina', 'laurel', 'cereza',
    'gordo', 'delgada', 'mayor', 'menor', 'largo', 'corto', 'nuevo', 'viejo', 'sano', 'claro', 'oscuro',
    'negro', 'pobre', 'rico', 'galan', 'gallardo', 'valiente', 'hermoso', 'bonito', 'lindo', 'sastre',
    'zapatero', 'molinero', 'vaquero', 'guerrero', 'soldado', 'obispo', 'abad', 'prior', 'fraile', 'monje',
    'diez', 'ciento', 'mil', 'cuadrado', 'redonda', 'cruces', 'merino',
    'estado', 'vida', 'muerte', 'sueno', 'dolor', 'calor', 'frio', 'aire', 'agua', 'luz', 'linea', 'punto',
    'medio', 'centro', 'lado', 'parte', 'cabello', 'caro', 'barato', 'peso', 'talla', 'cama', 'sillon', 'silla',
    // términos clínicos con forma de apellido
    'murphy', 'blumberg', 'bentall', 'schmorl', 'simpson', 'hatle', 'coanda', 'barthel', 'his', 'doppler',
    'sorin', 'biotronik', 'parkinson', 'alzheimer', 'crohn', 'graves', 'addison', 'cushing', 'basedow',
    'glasgow', 'blatchford', 'rockall', 'child', 'pugh', 'wells', 'killip', 'nyha', 'holter', 'gram', 'apgar',
    'romberg', 'babinski', 'lasegue', 'tinel', 'phalen', 'valsalva', 'trendelenburg', 'fowler', 'hartmann',
    'whipple', 'nissen', 'barrett', 'wilson', 'hodgkin', 'paget', 'raynaud', 'sjogren', 'guillain', 'barre',
    'down', 'turner', 'marfan', 'meniere', 'bell', 'charcot', 'wernicke', 'korsakoff', 'huntington',
  ].map(fold),
);

/** Abreviaturas frecuentes de nombres de pila: se buscan también en su forma completa. */
const GIVEN_ALIASES: Array<[RegExp, string]> = [
  [/^(m\.?\s?ª|m\.?\s?a\.|ma\.?|m\.)$/, String.raw`(?:m\.?\s?ª\.?|ma\.|maria)`],
  [/^(maria)$/, String.raw`(?:m\.?\s?ª\.?|ma\.|maria)`],
  [/^(fco\.?|francisco)$/, String.raw`(?:fco\.?|francisco)`],
  [/^(jose|j\.?\s?º)$/, String.raw`(?:jose|j\.?\s?º)`],
  [/^(ant\.?|antonio)$/, String.raw`(?:ant\.|antonio)`],
];

export interface NameParts {
  /** Cada elemento es una unidad: «DE LA FUENTE», «PÉREZ-LLORCA», «JOSÉ». */
  given: string[];
  surnames: string[];
}

const HONORIFIC = /^(?:dra?|sra?|srta|dña|dª|d\.ª|don|doña|d)\.?\s+/i;

/** «APELLIDO1 APELLIDO2, NOMBRE» o «Nombre Apellido1 Apellido2». */
export function parseName(value: string): NameParts {
  const s = squash(value.replace(HONORIFIC, '')).replace(/[.;:]+$/, '').replace(/^[:\-–\s]+/, '');
  if (s.includes(',')) {
    const [left, ...rest] = s.split(',');
    return { surnames: units(left ?? ''), given: units(rest.join(' ')) };
  }
  const u = units(s);
  // Sin coma: nombre(s) seguido(s) de dos apellidos, como en «Ana María Ruiz Soto».
  if (u.length >= 3) return { given: u.slice(0, u.length - 2), surnames: u.slice(-2) };
  if (u.length === 2) return { given: u.slice(0, 1), surnames: u.slice(1) };
  return { given: u, surnames: [] };
}

/** Agrupa las partículas con la palabra que las sigue: «de la Fuente» es una unidad. */
function units(s: string): string[] {
  const words = squash(s).split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let pending: string[] = [];
  for (const w of words) {
    if (PARTICLES.has(fold(w))) {
      pending.push(w);
      continue;
    }
    out.push([...pending, w].join(' '));
    pending = [];
  }
  if (pending.length && out.length) out[out.length - 1] += ` ${pending.join(' ')}`;
  return out;
}

/** Palabras significativas (sin partículas), separando también los guiones. */
export function nameWords(value: string): string[] {
  const { given, surnames } = parseName(value);
  return [...surnames, ...given]
    .flatMap(u => u.split(/[\s-]+/))
    .map(w => fold(w).replace(/[.]/g, ''))
    .filter(w => w.length >= 2 && !PARTICLES.has(w));
}

/** Expresión (sobre texto plegado) para una palabra de un nombre. */
function wordSource(word: string): string {
  const f = fold(word);
  for (const [re, src] of GIVEN_ALIASES) if (re.test(f)) return src;
  return f
    .replace(/\.$/, '')
    .split(/-/)
    .map(part =>
      part
        .split("'")
        .map(escapeRegExp)
        .join("'?"),
    )
    .join(String.raw`[\s-]?`) + (f.endsWith('.') ? String.raw`\.?` : '');
}

/** Expresión para una unidad («de la Fuente»): las partículas son opcionales salvo la última palabra. */
function unitSource(unit: string): string {
  const ws = unit.split(/\s+/);
  const last = ws.pop()!;
  const particles = ws.map(w => `(?:${escapeRegExp(fold(w))}\\s+)?`).join('');
  return particles + wordSource(last);
}

const JOIN = String.raw`[\s\u00a0,]+`;

export interface NamePatterns {
  /** Secuencias de dos o más palabras (fuente RegExp sobre texto plegado), sin distinguir mayúsculas. */
  phrases: string[];
  /** Secuencias formadas solo por palabras ambiguas («Dolores Campos»): cada palabra con mayúscula. */
  strictPhrases: string[];
  /** Palabras sueltas (fuente RegExp): solo si en el texto empiezan por mayúscula. */
  tokens: string[];
  /** Iniciales con puntos («J.M.M.E.»). */
  initials: string[];
}

export function namePatterns(value: string): NamePatterns {
  const { given, surnames } = parseName(value);
  const g = given;
  const s = surnames;
  const phrases: string[][] = [];
  const add = (us: string[]) => {
    if (us.length >= 2) phrases.push(us);
  };
  add([...s, ...g]);
  add([...g, ...s]);
  add(s);
  add(g);
  if (g.length && s.length) {
    add([...g, s[0]!]);
    add([g[0]!, ...s]);
    add([g[0]!, s[0]!]);
    add([s[0]!, ...g]);
    add([s[0]!, g[0]!]);
  }
  // Apellido compuesto con guion: también cada parte junto al nombre.
  const seen = new Set<string>();
  const phraseSources: string[] = [];
  const strictSources: string[] = [];
  const ambiguousUnit = (u: string) => AMBIGUOUS.has(fold(u.split(/\s+/).pop()!).replace(/[.]/g, ''));
  for (const p of phrases.sort((a, b) => b.length - a.length)) {
    const src = p.map(unitSource).join(JOIN);
    if (seen.has(src)) continue;
    seen.add(src);
    const full = p.length === g.length + s.length && p.length >= 3;
    (p.every(ambiguousUnit) && !full ? strictSources : phraseSources).push(src);
  }

  const tokens: string[] = [];
  for (const u of [...s, ...g]) {
    for (const w of u.split(/[\s-]+/)) {
      const f = fold(w).replace(/[.]/g, '');
      if (f.replace(/'/g, '').length < 3 || PARTICLES.has(f) || AMBIGUOUS.has(f)) continue;
      tokens.push(wordSource(w));
    }
  }

  const letters = [...g, ...s].map(u => fold(u.split(/\s+/).pop()!).charAt(0)).filter(c => /[a-z]/.test(c));
  const initials = letters.length >= 3 ? [letters.map(c => `${c}\\.\\s?`).join('')] : [];

  return { phrases: phraseSources, strictPhrases: strictSources, tokens: [...new Set(tokens)], initials };
}
