import { fold } from './fold';
import type { Category, Options, Span } from './types';

/**
 * Detectores genéricos: datos con formato reconocible que se sustituyen en
 * cualquier parte del documento, aunque no estén junto a una etiqueta.
 */

export const PRIORITY = {
  label: 100,
  exact: 92,
  phrase: 90,
  token: 88,
  strong: 80, // email, DNI, IBAN, tarjeta, fecha de nacimiento con contexto
  context: 75, // valores tras «NHC», «Colegiado», «Teléfono»…
  phone: 70,
  address: 60,
  centre: 50,
  number: 40,
  person: 30,
} as const;

const B = String.raw`(?<![\p{L}\p{N}])`; // inicio de palabra (Unicode)
const E = String.raw`(?![\p{L}\p{N}])`; // fin de palabra (Unicode)

const UP = String.raw`[\p{Lu}]`;
const LOW = String.raw`[\p{Ll}]`;
/** Palabra de un nombre propio: «García», «GARCÍA», «J.», «O'Donnell», «Pérez-Llorca». */
export const NAME_TOKEN = String.raw`(?:${UP}${LOW}+(?:[-'’]${UP}?${LOW}+)*|${UP}{2,}(?:[-'’]${UP}+)*|${UP}\.)`;
const PARTICLE = String.raw`(?:de|del|la|las|los|y|i|da|dos|van|von|DE|DEL|LA|LAS|LOS|Y)`;
/** Secuencia de 1 a 5 palabras de nombre, con partículas y coma opcional. */
export const NAME_SEQ = String.raw`${NAME_TOKEN}(?:,?[ \t ]+(?:${PARTICLE}[ \t ]+)*${NAME_TOKEN}){0,4}`;

/** Genera variantes «calle», «Calle», «CALLE» sin usar la bandera i (que afectaría a \p{Lu}). */
function cases(words: string[]): string {
  const out = new Set<string>();
  for (const w of words) {
    out.add(w);
    out.add(w.charAt(0).toUpperCase() + w.slice(1));
    out.add(w.toUpperCase());
  }
  return [...out]
    .sort((a, b) => b.length - a.length)
    .map(w => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
    .join('|');
}

interface Detector {
  rule: string;
  category: Category;
  priority: number;
  re: RegExp;
  /** Grupo de captura que se sustituye (por defecto, toda la coincidencia). */
  group?: number;
  /** Validación adicional del texto sustituido. */
  valid?: (value: string, full: RegExpExecArray) => boolean;
  when?: (o: Options) => boolean;
}

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

export function dniChecksumOk(raw: string): boolean {
  const s = raw.toUpperCase().replace(/[\s.-]/g, '');
  const m = /^([XYZ]?)(\d{7,8})([A-Z])$/.exec(s);
  if (!m) return false;
  const prefix = m[1] ? 'XYZ'.indexOf(m[1]).toString() : '';
  const num = Number(prefix + m[2]);
  return DNI_LETTERS[num % 23] === m[3];
}

function luhnOk(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (alt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function ibanOk(raw: string): boolean {
  const s = raw.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? (ch.charCodeAt(0) - 55).toString() : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

const STREET_WORDS = [
  'calle', 'avenida', 'avda.', 'avda', 'av.', 'plaza', 'pza.', 'pza', 'paseo', 'pº', 'urbanización',
  'urbanizacion', 'urb.', 'camino', 'carretera', 'ctra.', 'ctra', 'barriada', 'bda.', 'ronda', 'travesía',
  'travesia', 'glorieta', 'pasaje', 'callejón', 'callejon', 'carrer', 'rúa', 'rua', 'polígono', 'poligono',
  'edificio', 'edif.', 'bloque', 'portal', 'residencial', 'conjunto', 'lugar', 'partida', 'diseminado',
];

const CENTRE_WORDS = [
  'hospital', 'clínica', 'clinica', 'centro de salud', 'centro médico', 'centro medico', 'policlínica',
  'policlinica', 'sanatorio', 'residencia', 'ambulatorio', 'consultorio', 'complejo hospitalario',
  'centro hospitalario', 'hospital universitario', 'centro de especialidades', 'c.s.', 'chare', 'h.u.',
];

const DETECTORS: Detector[] = [
  {
    rule: 'email',
    category: 'EMAIL',
    priority: PRIORITY.strong,
    re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
  },
  {
    rule: 'url',
    category: 'URL',
    priority: PRIORITY.strong,
    re: new RegExp(String.raw`${B}(?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:)]`, 'gu'),
    when: o => o.urls,
  },
  {
    rule: 'iban',
    category: 'IBAN',
    priority: PRIORITY.strong,
    re: new RegExp(String.raw`${B}[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?${E}`, 'gu'),
    valid: v => ibanOk(v),
  },
  {
    rule: 'tarjeta-bancaria',
    category: 'TARJETA_BANCARIA',
    priority: PRIORITY.strong,
    re: /(?<![\d.,])(?:\d[ -]?){12,18}\d(?![\d.,])/gu,
    valid: v => luhnOk(v),
  },
  {
    rule: 'dni',
    category: 'DNI',
    priority: PRIORITY.strong,
    re: new RegExp(String.raw`${B}(\d{1,2}\.?\d{3}\.?\d{3})[ -]?([A-Za-z])${E}`, 'gu'),
    // Forma compacta (8 cifras + letra): se acepta siempre. Con puntos,
    // espacios o minúscula, solo si la letra de control es correcta.
    valid: (v, m) => {
      const compact = /^\d{8}[A-Z]$/.test(v);
      return compact || dniChecksumOk(m[1]! + m[2]!);
    },
  },
  {
    rule: 'nie',
    category: 'DNI',
    priority: PRIORITY.strong,
    re: new RegExp(String.raw`${B}[XYZxyz][ -]?\d{7}[ -]?[A-Za-z]${E}`, 'gu'),
  },
  {
    rule: 'nss',
    category: 'NSS',
    priority: PRIORITY.context,
    re: /(?<![\d.,])\d{2}[ /-]\d{8}[ /-]\d{2}(?![\d.,])/gu,
  },
  {
    rule: 'fnac-contexto',
    category: 'FECHA_NACIMIENTO',
    priority: PRIORITY.strong,
    re: new RegExp(
      String.raw`(?:${cases(['fecha de nacimiento', 'f. nac.', 'f.nac.', 'f. nacimiento', 'nacido el', 'nacida el', 'nacido el día', 'nacida el día', 'nacido en fecha', 'nacida en fecha', 'nacimiento'])})\s*:?\s*(\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}|\d{1,2} de \p{L}+ de \d{4})`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'nhc-contexto',
    category: 'NHC',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:NHC|N\.\s?H\.\s?C\.|nhc|${cases(['historia clínica', 'historia clinica', 'historia', 'historial'])})(?:\s*(?:N[º°o]\.?|n[º°o]\.?|núm\.?|num\.?|número|numero))?\s*:?\s*([A-Z]{0,3}-?\d{4,}[A-Z]?)${E}`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'colegiado-contexto',
    category: 'COLEGIADO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:${cases(['colegiado', 'colegiada', 'col.', 'nº col.', 'nº colegiado', 'n.º colegiado'])})(?:\s*(?:N[º°o]\.?|n[º°o]\.?|NÚM\.?|Núm\.?|núm\.?|num\.?|Num\.?|número|Número))?\s*:?\s*(\d{4,}(?:[ /-]\d+)*)`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'telefono-contexto',
    category: 'TELEFONO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:${cases(['teléfono', 'telefono', 'teléfonos', 'telefonos', 'tlf.', 'tlf', 'tlfno.', 'tfno.', 'tfno', 'telf.', 'tel.', 'móvil', 'movil', 'fax'])})\s*:?\s*((?:\+|00)?\d[\d .-]{6,}\d)`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'telefono',
    category: 'TELEFONO',
    priority: PRIORITY.phone,
    re: /(?<![\p{L}\p{N}.,/])(?:(?:\+|00)34[ .-]?)?[6789]\d{2}(?:[ .-]?\d{2,3}){2,3}(?![\p{N}/]|[.,]\d|[ .-]\d)/gu,
    valid: v => {
      const d = v.replace(/\D/g, '').replace(/^(0034|34)(?=\d{9}$)/, '');
      return d.length === 9;
    },
  },
  {
    rule: 'cp-contexto',
    category: 'CP',
    priority: PRIORITY.context,
    re: new RegExp(String.raw`${B}(?:C\.\s?P\.|CP|${cases(['código postal', 'codigo postal', 'c.p.'])})\s*:?\s*(\d{5})${E}`, 'gu'),
    group: 1,
  },
  {
    rule: 'numero-largo',
    category: 'IDENTIFICADOR',
    priority: PRIORITY.number,
    re: /(?<![\p{L}\p{N}.,/^])\d{7,}(?![\p{L}\p{N}]|[.,]\d)/gu,
  },
  {
    rule: 'codigo-alfanumerico',
    category: 'IDENTIFICADOR',
    priority: PRIORITY.number,
    re: new RegExp(String.raw`${B}[A-Z]{1,3}-?\d{5,}[A-Z]?${E}`, 'gu'),
  },
  {
    rule: 'firma',
    category: 'MEDICO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:FDO|Fdo|fdo|FIRMADO|Firmado|firmado)\.?\s*:?\s*(?:(?:por\s+)?(?:el|la|EL|LA)\s+)?(?:(?:Dra?|DRA?)\.?\s+)?(${NAME_SEQ})`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'tratamiento',
    category: 'PERSONA',
    priority: PRIORITY.person,
    re: new RegExp(
      String.raw`${B}(?:Dra?|DRA?|Sra?|SRA?|Srta|SRTA|Dña|DÑA|Dª|Don|DON|Doña|DOÑA)(?:\.|${E})[ \t ]*(${NAME_SEQ})`,
      'gu',
    ),
    group: 1,
  },
];

/** Comprueba si el tratamiento que precede es de médico («Dr.», «Dra.»). */
function isDoctorTitle(text: string, start: number): boolean {
  const before = text.slice(Math.max(0, start - 8), start);
  return /(?:dra?|DRA?)\.?[ \t ]*$/i.test(before) && !/s(?:ra?|rta)\.?[ \t ]*$/i.test(before);
}

/** Recorta palabras finales que no son parte del nombre («de», «la»…) y puntuación. */
function trimName(text: string, start: number, end: number): [number, number] {
  let s = text.slice(start, end);
  for (;;) {
    const t = s.replace(/[,\s ]+$/, '').replace(/(?:[ \t ]+(?:de|del|la|las|los|y|DE|DEL|LA|LAS|LOS|Y))+$/, '');
    if (t === s) break;
    s = t;
  }
  return [start, start + s.length];
}

export function detectGeneric(text: string, options: Options): Span[] {
  const spans: Span[] = [];
  for (const d of DETECTORS) {
    if (d.when && !d.when(options)) continue;
    d.re.lastIndex = 0;
    for (let m = d.re.exec(text); m; m = d.re.exec(text)) {
      if (m[0].length === 0) {
        d.re.lastIndex++;
        continue;
      }
      const g = d.group ?? 0;
      const value = m[g];
      if (value === undefined || value === '') continue;
      // En todos los detectores con grupo, el grupo es el final de la coincidencia.
      let start = g === 0 ? m.index : m.index + m[0].lastIndexOf(value);
      let end = start + value.length;
      if (d.valid && !d.valid(value, m)) continue;
      let category = d.category;
      if (d.rule === 'tratamiento' || d.rule === 'firma') {
        [start, end] = trimName(text, start, end);
        if (end <= start) continue;
        if (d.rule === 'tratamiento' && isDoctorTitle(text, start)) category = 'MEDICO';
      }
      spans.push({ start, end, category, priority: d.priority, rule: d.rule });
    }
  }
  spans.push(...detectAddresses(text));
  if (options.centros) spans.push(...detectCentres(text));
  return spans;
}

const STREET_RE = new RegExp(String.raw`${B}(?:C\/|c\/|${cases(STREET_WORDS)})(?=[ \t ]*[\p{Lu}\d])`, 'gu');

/** Direcciones: tipo de vía + nombre en mayúscula + número (y piso/puerta). */
export function detectAddresses(text: string): Span[] {
  const spans: Span[] = [];
  STREET_RE.lastIndex = 0;
  for (let m = STREET_RE.exec(text); m; m = STREET_RE.exec(text)) {
    const start = m.index;
    const after = start + m[0].length;
    // El tramo candidato acaba en un punto final de frase, «;», «:», salto de línea o paréntesis.
    const rest = text.slice(after, after + 90);
    const stop = rest.search(/[;:\n()]|\.(?:\s|$)(?!\s*\d)/);
    const segment = stop === -1 ? rest : rest.slice(0, stop);
    if (!/^[ \t ]*\p{Lu}/u.test(segment) && !/^[ \t ]*\d/.test(segment)) continue;
    // Número de portal: «, 21», «Nº 21», «nº 3, 2º B», «s/n».
    const num = /^(.*?(?:,|\s)\s*(?:n[º°o]\.?|N[º°O]\.?|núm\.?|num\.?|NÚM\.?|número)?\s*(?:\d+[A-Za-z]?|s\/n|S\/N))(?:\s*,?\s*(?:\d+[º°ª]?\s*-?\s*[A-Za-z]?|(?:bajo|BAJO|ático|ÁTICO|pta\.?|puerta|esc\.?|bloque|blq\.?|portal)[^,]*?)){0,3}/u.exec(
      segment,
    );
    let end: number;
    if (num) {
      end = after + num[0].replace(/[\s,]+$/, '').length;
    } else if (/^(?:c\/|calle|avda\.?|avenida|plaza|paseo|urbanizaci[oó]n|urb\.|carretera|ctra\.?)$/i.test(m[0].trim())) {
      // Sin número: solo si sigue un nombre de vía en mayúsculas iniciales.
      const nm = new RegExp(String.raw`^[ \t ]*${NAME_SEQ}`, 'u').exec(segment);
      if (!nm) continue;
      end = after + nm[0].length;
    } else continue;
    spans.push({ start, end, category: 'DIRECCION', priority: PRIORITY.address, rule: 'direccion' });
  }
  return spans;
}

const CENTRE_RE = new RegExp(
  String.raw`${B}(?:${cases(CENTRE_WORDS)})(?:[ \t ]+(?:(?:de|del|la|las|los|y|el|DE|DEL|LA|LAS|LOS|Y|EL)[ \t ]+)*(?:${UP}[\p{L}'’-]*|\d+${E}))+`,
  'gu',
);

const GENERIC_CENTRE = /^(hospital|clinica|residencia|centro de salud)\s+(de\s+dia|universitario|general|comarcal|regional|privado|publico)$/;

export function detectCentres(text: string): Span[] {
  const spans: Span[] = [];
  CENTRE_RE.lastIndex = 0;
  for (let m = CENTRE_RE.exec(text); m; m = CENTRE_RE.exec(text)) {
    let s = m[0];
    s = s.replace(/(?:[ \t ]+(?:de|del|la|las|los|y|el|DE|DEL|LA|LAS|LOS|Y|EL))+$/u, '');
    const f = fold(s).replace(/\s+/g, ' ');
    if (GENERIC_CENTRE.test(f)) continue;
    if (/^(hospital|clinica)\s+de\s+dia\b/.test(f)) continue;
    spans.push({ start: m.index, end: m.index + s.length, category: 'CENTRO', priority: PRIORITY.centre, rule: 'centro' });
  }
  return spans;
}
