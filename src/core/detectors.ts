import { fold } from './fold';
import { AMBIGUOUS, PARTICLES } from './names';
import type { Category, Options, Span } from './types';

/**
 * Detectores genéricos: datos con formato reconocible que se sustituyen en
 * cualquier parte del documento, aunque no estén junto a una etiqueta.
 */

export const PRIORITY = {
  label: 100,
  whole: 96, // email y URL: enteros, aunque lleven un nombre dentro
  exact: 92,
  phrase: 90,
  token: 88,
  strong: 80, // email, DNI, IBAN, tarjeta, fecha de nacimiento con contexto
  context: 75, // valores tras «NHC», «Colegiado», «Teléfono», «Nº episodio»…
  phone: 70,
  address: 60,
  centre: 50,
  number: 40,
  person: 30,
} as const;

const B = String.raw`(?<![\p{L}\p{N}])`; // inicio de palabra (Unicode)
const E = String.raw`(?![\p{L}\p{N}])`; // fin de palabra (Unicode)
const SP = String.raw`[ \t\u00a0\u202f]`;

const UP = String.raw`[\p{Lu}]`;
const LOW = String.raw`[\p{Ll}]`;
const APOS = String.raw`['’]`;
/** Palabra de un nombre propio: «García», «GARCÍA», «O’Donnell», «D'Ors», «Pérez-Llorca». */
const NAME_WORD = String.raw`(?:(?:[OoDdLl]${APOS})?(?:${UP}${LOW}+(?:[-'’]${UP}?${LOW}+)*|${UP}{2,}(?:[-'’]${UP}+)*))`;
/** Iniciales («J.», «J.L.») y abreviaturas de María («Mª», «M.ª»). */
const NAME_ABBR = String.raw`(?:M\.?\s?ª\.?|${UP}\.(?:${UP}\.){0,2})`;
export const NAME_TOKEN = String.raw`(?:${NAME_ABBR}|${NAME_WORD})`;
const PARTICLE = String.raw`(?:de|del|la|las|los|y|i|da|dos|van|von|el|al|DE|DEL|LA|LAS|LOS|Y|EL|AL)`;
/** Secuencia de nombre sin comas (contexto de tratamiento o firma): puede empezar por partícula. */
const SPN = String.raw`(?:${SP}|\n)`;
export const NAME_SEQ = String.raw`(?:${PARTICLE}${SP}+)*${NAME_TOKEN}(?:${SPN}*(?:${PARTICLE}${SP}+)*${NAME_TOKEN}){0,5}`;

/** Palabras que cortan una secuencia de nombre («Dr. Urquiola, Médico Adjunto de Cardiología»). */
const ROLE_STOP = new Set(
  [
    'medico', 'medica', 'adjunto', 'adjunta', 'jefe', 'jefa', 'residente', 'mir', 'enfermero', 'enfermera',
    'servicio', 'unidad', 'seccion', 'medicina', 'cirugia', 'urgencias', 'consulta', 'consultas', 'hospital',
    'clinica', 'centro', 'planta', 'especialista', 'facultativo', 'facultativa', 'colegiado', 'colegiada',
    'col', 'fdo', 'firmado', 'dr', 'dra', 'tutor', 'tutora', 'responsable', 'coordinador', 'coordinadora',
    'interna', 'general', 'atencion', 'primaria', 'equipo', 'area', 'r1', 'r2', 'r3', 'r4', 'r5', 'due',
    // encabezados de sección
    'tratamiento', 'diagnostico', 'diagnosticos', 'antecedentes', 'exploracion', 'evolucion', 'plan', 'juicio',
    'motivo', 'informe', 'conclusion', 'conclusiones', 'comentario', 'observaciones', 'recomendaciones',
    'revision', 'analitica', 'pruebas', 'anamnesis', 'enfermedad', 'situacion', 'alta', 'ingreso',
    // palabras funcionales (en mayúsculas pasan por nombre)
    'en', 'con', 'por', 'para', 'que', 'desde', 'sin', 'sobre', 'tras', 'entre', 'hasta', 'segun', 'durante',
    'mediante', 'a', 'se', 'su', 'sus', 'es', 'fue', 'ha', 'le', 'lo', 'como', 'cuando', 'donde', 'pero', 'o',
    'u', 'ni', 'este', 'esta', 'ese', 'esa', 'un', 'una', 'no', 'si', 'ya', 'muy', 'mas', 'paciente',
  ].map(fold),
);
const ROLE_SUFFIX = /(logia|iatria|grafia|scopia|terapia)$/;
/** Siglas clínicas que no son nombres aunque vayan en mayúsculas tras «Firmado». */
const ACRONYM_STOP = new Set(['ci', 'ecg', 'inr', 'tac', 'tc', 'rm', 'rx', 'hta', 'dm', 'ic', 'fa', 'epoc', 'acv', 'iam', 'uci', 'nhc', 'dni', 'cip']);

/** Genera variantes «calle», «Calle», «CALLE» sin usar la bandera i (que afectaría a \p{Lu}). */
function cases(words: string[], opts: { lower?: boolean } = {}): string {
  const out = new Set<string>();
  for (const w of words) {
    if (opts.lower !== false) out.add(w);
    out.add(w.charAt(0).toUpperCase() + w.slice(1));
    out.add(w.toUpperCase());
    out.add(w.split(' ').map(x => (PARTICLES.has(x) ? x : x.charAt(0).toUpperCase() + x.slice(1))).join(' '));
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
  /** Recortar como un nombre (roles, partículas finales). */
  name?: boolean;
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

const isDateLike = (v: string) =>
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(v) || /^\d{4}[/.-]\d{1,2}[/.-]\d{1,2}$/.test(v) || /^\d{1,2}[/.-]\d{4}$/.test(v);

/** Unidades: un número largo seguido de ellas es un valor analítico, no un identificador. */
const UNIT_AFTER = String.raw`(?!${SP}*(?:\/|copias|cop\.|UI|U${E}|ui${E}|IU|mg|µg|mcg|ng|pg|ml|mL|dl|dL|l${E}|L${E}|c[ée]l|x${SP}?10|×|UFC|ufc|%|mm|cm|kg|g${E}|mmol|mEq|meq|uds?${E}|unidades|log|años|pacientes|habitantes|euros|€))`;

/** Identificador con separadores («M26-04512», «2026/118234», «TC-2611-0087»). */
function separatedIdOk(v: string): boolean {
  const digits = (v.match(/\d/g) ?? []).length;
  if (digits < 4 || isDateLike(v)) return false;
  const segs = v.split(/[/-]/);
  const letters = /[A-Z]/.test(v);
  if (!letters) return segs.some(s => s.length >= 5);
  return segs.some(s => (s.match(/\d/g) ?? []).length >= 3);
}

/** Código alfanumérico sin separadores («18AV12345», «VAAR0840217003», «B01234»). */
function mixedIdOk(v: string): boolean {
  const digits = (v.match(/\d/g) ?? []).length;
  if (!/[A-Z]/.test(v) || digits < 5) return false;
  if (/(UFC|UI|MG|ML|KG|MMHG|MEQ|MMOL|UD|UDS)$/.test(v)) return false;
  return true;
}

const STREET_WORDS = [
  'calle', 'avenida', 'avda.', 'avda', 'av.', 'plaza', 'pza.', 'pza', 'paseo', 'pº', 'urbanización',
  'urbanizacion', 'urb.', 'camino', 'carretera', 'ctra.', 'ctra', 'barriada', 'bda.', 'ronda', 'travesía',
  'travesia', 'glorieta', 'pasaje', 'callejón', 'callejon', 'carrer', 'rúa', 'polígono', 'poligono', 'edificio',
  'edif.', 'residencial', 'partida', 'diseminado', 'paraje', 'cortijo', 'finca', 'lugar', 'barrio', 'colonia',
];

const CENTRE_WORDS = [
  'hospital', 'clínica', 'clinica', 'centro de salud', 'centro médico', 'centro medico', 'policlínica',
  'policlinica', 'sanatorio', 'residencia', 'ambulatorio', 'consultorio', 'complejo hospitalario',
  'centro hospitalario', 'hospital universitario', 'centro de especialidades', 'c.s.', 'h.u.', 'chare',
  'hosp.', 'hosp. univ.', 'h. univ.', 'cs', 'c. s.', 'cap', 'hospital comarcal', 'hospital regional',
];

/** En un texto en mayúsculas, solo es un centro si sigue una palabra típica de nombre de centro. */
const CENTRE_QUALIFIERS = new Set(
  [
    'universitario', 'universitaria', 'clinico', 'clinica', 'virgen', 'san', 'santa', 'santo', 'nuestra', 'ntra',
    'nra', 'materno', 'infantil', 'regional', 'comarcal', 'provincial', 'quiron', 'quironsalud', 'vithas', 'hm',
    'xanit', 'parque', 'costa', 'nisa', 'sanitas', 'asisa', 'dkv', 'adeslas', 'reina', 'rey', 'principe',
    'infanta', 'doctor', 'dr', 'general', 'militar', 'naval', 'la', 'el', 'los', 'las',
  ].map(fold),
);

const GENERIC_CENTRE = /^(hospital|clinica|residencia|centro de salud|ambulatorio|consultorio|cs|c\.s\.)(\s+(de\s+dia|universitario|general|comarcal|regional|privado|publico|de\s+referencia|de\s+agudos|de\s+media\s+estancia|mental))?$/;

const TITLES_DOCTOR = String.raw`(?:Dr\.?\s?ª|Dra|Dres|Drs|Dr|dra|dres|dr|DRA|DRES|DR|Doctora|doctora|DOCTORA|Doctor|doctor|DOCTOR)`;
const TITLES_PERSON = String.raw`(?:Sr\.?\s?ª|Sra|Srta|Sres|Sras|Sr|sra|srta|sr|SRA|SRTA|SR|D\.?\s?ª|Dª|Dña|dña|DÑA|Doña|doña|DOÑA|Don|don|DON|Señora|señora|SEÑORA|Señorita|señorita|Señor|señor|SEÑOR)`;
const KINSHIP = cases([
  'hijo', 'hija', 'hijos', 'hijas', 'marido', 'esposo', 'esposa', 'mujer', 'pareja', 'madre', 'padre', 'hermano',
  'hermana', 'nieto', 'nieta', 'sobrino', 'sobrina', 'yerno', 'nuera', 'cuñado', 'cuñada', 'suegro', 'suegra',
  'cuidador', 'cuidadora', 'vecino', 'vecina', 'amigo', 'amiga', 'tutor', 'tutora', 'compañero', 'compañera',
  'primo', 'prima', 'tío', 'tía', 'abuelo', 'abuela', 'cónyuge',
], { lower: true });

const DETECTORS: Detector[] = [
  {
    rule: 'email',
    category: 'EMAIL',
    priority: PRIORITY.whole,
    re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
  },
  {
    rule: 'url',
    category: 'URL',
    priority: PRIORITY.whole,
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
    re: /(?<![\d.,])(?:\d[ -]?){12,18}\d(?!\d|[.,]\d)/gu,
    valid: v => luhnOk(v),
  },
  {
    rule: 'dni',
    category: 'DNI',
    priority: PRIORITY.strong,
    re: new RegExp(String.raw`${B}(\d{1,2}[.\s]?\d{3}[.\s]?\d{3})${SP}?-?${SP}?([A-Za-z])${E}`, 'gu'),
    // 8 cifras + letra mayúscula: siempre (aunque la letra no cuadre: errores de tecleo).
    // 7 cifras o letra minúscula: solo si la letra de control es correcta.
    valid: (_v, m) => {
      const digits = m[1]!.replace(/\D/g, '');
      if (digits.length === 8 && /[A-Z]/.test(m[2]!)) return true;
      return dniChecksumOk(digits + m[2]!);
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
    re: /(?<![\d.,/])(?:\d{2}[ \u00a0/-]?\d{8}[ \u00a0/-]?\d{2}|\d{2}[ \u00a0/-]\d{4}[ \u00a0/-]\d{4}[ \u00a0/-]\d{2}|\d{2}\/\d{10})(?!\d|[.,]\d)/gu,
  },
  {
    rule: 'fnac-contexto',
    category: 'FECHA_NACIMIENTO',
    priority: PRIORITY.strong,
    re: new RegExp(
      String.raw`(?:${cases(['fecha de nacimiento', 'f. nac.', 'f.nac.', 'f. nacimiento', 'fec. nac.', 'nacido el', 'nacida el', 'nacido el día', 'nacida el día', 'nacido en fecha', 'nacida en fecha', 'nacimiento', 'nacido en', 'nacida en', 'nació el', 'nació en'])})\s*:?\s*(\d{1,2}\s*[/.-]\s*(?:\d{1,2}|[IVXivx]{1,4}|\p{L}{3,10})\s*[/.-]\s*\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2} de \p{L}+ de \d{4}|\p{L}+ de \d{4}|\d{4})`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'nhc-contexto',
    category: 'NHC',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:NHC|N\.\s?H\.\s?C\.|H\.\s?C\.|nhc|HC|Hª|H\.ª|${cases(['historia clínica', 'historia clinica', 'historia', 'historial', 'hª clínica', 'hª clinica'])})(?:${SP}*(?:N[º°o]\.?|n[º°o]\.?|núm\.?|num\.?|número|numero))?(?:[^:.;\n\d]{0,45}:)?\s*([A-Z]{0,4}[-/]?\d[\dA-Z/\-]{3,})${E}`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'colegiado-contexto',
    category: 'COLEGIADO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:${cases(['colegiado', 'colegiada', 'nº col.', 'nº colegiado', 'n.º colegiado', 'col. nº', 'col. núm.', 'núm. col.', 'cmp', 'nº cmp'])})(?:${SP}*(?:N[º°o]\.?|n[º°o]\.?|NÚM\.?|Núm\.?|núm\.?|num\.?|Num\.?|número|Número))?${SP}*:?${SP}*(\d{2,}(?:[ /-]\d+)*)`,
      'gu',
    ),
    group: 1,
  },
  {
    rule: 'id-contexto',
    category: 'IDENTIFICADOR',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:(?:N[º°o]\.?|n[º°o]\.?|Núm\.?|núm\.?|Número|número|NÚMERO)${SP}*(?:de${SP}+|del${SP}+)?(?:${cases(['episodio', 'petición', 'peticion', 'muestra', 'informe', 'estudio', 'registro', 'autorización', 'autorizacion', 'siniestro', 'póliza', 'poliza', 'expediente', 'ingreso', 'solicitud', 'orden', 'caso', 'volante', 'asistencia', 'proceso', 'acceso', 'afiliación', 'afiliacion', 'tarjeta', 'paciente', 'usuario', 'empleado', 'trabajador', 'socio', 'afiliado', 'cliente', 'parte', 'accidente', 'atestado', 'diligencias'])})|${cases(['episodio', 'petición', 'muestra', 'ref.', 'referencia', 'expediente', 'siniestro', 'póliza', 'autorización', 'accession', 'acc.', 'localizador', 'csv', 'código seguro de verificación', 'id paciente', 'cip', 'cip sns', 'cip autonómico', 'tis', 'tsi', 'tarjeta sanitaria', 'naf', 'nuhsa', 'pasaporte', 'nº pasaporte'], { lower: false })})\s*:?\s*(?:n[º°o]\.?${SP}*)?([A-Z0-9][A-Z0-9/.\-]{2,}[A-Z0-9](?:${SP}[A-Z0-9]{2,}(?![\p{L}]))?)`,
      'gu',
    ),
    group: 1,
    valid: v => (v.match(/\d/g) ?? []).length >= 3 && !isDateLike(v),
  },
  {
    rule: 'telefono-contexto',
    category: 'TELEFONO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:${cases(['teléfono', 'telefono', 'teléfonos', 'telefonos', 'tlf.', 'tlf', 'tlfno.', 'tfno.', 'tfno', 'telf.', 'tel.', 'móvil', 'movil', 'fax', 'contacto'])})\s*:?\s*((?:\+|00)?\d[\d .\-]{6,}\d)`,
      'gu',
    ),
    group: 1,
    valid: v => (v.match(/\d/g) ?? []).length >= 9,
  },
  {
    rule: 'telefono',
    category: 'TELEFONO',
    priority: PRIORITY.phone,
    re: /(?<![\p{L}\p{N}.,/])(?:(?:\+|00)34[ \u00a0.-]?)?[6789](?:[ \u00a0\u202f.-]?\d){8}(?![\p{N}/]|[.,]\d|[ \u00a0.-]\d)/gu,
  },
  {
    rule: 'telefono-internacional',
    category: 'TELEFONO',
    priority: PRIORITY.phone,
    re: /(?<![\p{L}\p{N}])(?:\+|00)(?!34)\d{1,3}(?:[ \u00a0.-]?\d){7,12}(?![\p{N}])/gu,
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
    re: new RegExp(String.raw`(?<![\p{L}\p{N}.,/^])\d{7,}(?![\p{L}\p{N}]|[.,]\d)${UNIT_AFTER}`, 'gu'),
  },
  {
    rule: 'id-separadores',
    category: 'IDENTIFICADOR',
    priority: PRIORITY.number,
    re: /(?<![\p{L}\p{N}/.\-])[A-Z0-9]+(?:[/-][A-Z0-9]+)+(?![\p{L}\p{N}]|[/-][\p{L}\p{N}])/gu,
    valid: v => separatedIdOk(v),
  },
  {
    rule: 'id-mixto',
    category: 'IDENTIFICADOR',
    priority: PRIORITY.number,
    re: /(?<![\p{L}\p{N}])[A-Z0-9]{6,}(?![\p{L}\p{N}])/gu,
    valid: v => mixedIdOk(v),
  },
  {
    rule: 'cip-letras',
    category: 'TARJETA_SANITARIA',
    priority: PRIORITY.number,
    re: /(?<![\p{L}\p{N}])[A-Z]{4}[ ]?\d{6,12}(?![\p{L}\p{N}])/gu,
  },
  {
    rule: 'firma',
    category: 'MEDICO',
    priority: PRIORITY.context,
    re: new RegExp(
      String.raw`${B}(?:(?:FDO|Fdo|fdo)\.?\s*:?|(?:FIRMADO|Firmado|firmado)(?:${SP}+(?:electrónicamente|electronicamente|digitalmente|ELECTRÓNICAMENTE|DIGITALMENTE))?${SP}*(?::|${SP}por\b:?)|(?:Revisado|Validado|Supervisado|Informado|Realizado|Dictado|Transcrito)${SP}+por${SP}*:?|V[ºo]${SP}?B[ºo]\.?${SP}*:?)\s*(?:(?:el|la|EL|LA)${SP}+)?(?:(?:Dra?|DRA?|dra?)\.?${SP}+)?(${NAME_SEQ})`,
      'gu',
    ),
    group: 1,
    name: true,
  },
  {
    rule: 'tratamiento-medico',
    category: 'MEDICO',
    priority: PRIORITY.person,
    re: new RegExp(String.raw`${B}${TITLES_DOCTOR}(?:\.|(?![\p{L}]))${SP}*(${NAME_SEQ})`, 'gu'),
    group: 1,
    name: true,
  },
  {
    rule: 'tratamiento',
    category: 'PERSONA',
    priority: PRIORITY.person,
    re: new RegExp(String.raw`${B}${TITLES_PERSON}(?:\.|(?![\p{L}]))${SP}*(${NAME_SEQ})`, 'gu'),
    group: 1,
    name: true,
  },
  {
    // «D. Ramón Ibarguren»: «D.» solo con dos o más palabras de nombre (no «vitamina D. Normal»).
    rule: 'tratamiento-d',
    category: 'PERSONA',
    priority: PRIORITY.person,
    re: new RegExp(String.raw`${B}D\.${SP}*(${NAME_WORD}${SP}+(?:${PARTICLE}${SP}+)*${NAME_WORD}(?:${SP}+(?:${PARTICLE}${SP}+)*${NAME_WORD}){0,3})`, 'gu'),
    group: 1,
    name: true,
  },
  {
    rule: 'parentesco',
    category: 'PERSONA',
    priority: PRIORITY.person,
    re: new RegExp(String.raw`${B}(?:${KINSHIP})(?:${SP}+(?:mayor|menor|pequeño|pequeña|mayores))?,?${SP}+(${NAME_SEQ})`, 'gu'),
    group: 1,
    name: true,
  },
  {
    rule: 'localidad-contexto',
    category: 'LOCALIDAD',
    priority: PRIORITY.address,
    re: new RegExp(
      String.raw`${B}(?:${cases(['vive', 'viven', 'reside', 'residen', 'residente', 'domiciliado', 'domiciliada', 'natural', 'procedente', 'nacido', 'nacida', 'empadronado', 'empadronada', 'afincado', 'afincada', 'vecino', 'vecina', 'convive', 'conviven'])})(?:${SP}+(?:sol[oa]|con${SP}+\p{L}+(?:${SP}+\p{L}+)?))?${SP}+(?:en|de)${SP}+(?:la${SP}+localidad${SP}+de${SP}+|el${SP}+municipio${SP}+de${SP}+|la${SP}+provincia${SP}+de${SP}+)?(${NAME_SEQ})`,
      'gu',
    ),
    group: 1,
    name: true,
  },
];

/** Lugares demasiado amplios para identificar a nadie («residente en Francia»). */
const BROAD_PLACES = new Set(
  [
    'espana', 'francia', 'portugal', 'marruecos', 'alemania', 'italia', 'rumania', 'reino', 'inglaterra', 'suiza',
    'belgica', 'holanda', 'irlanda', 'polonia', 'ucrania', 'rusia', 'china', 'argelia', 'senegal', 'nigeria',
    'ecuador', 'colombia', 'venezuela', 'argentina', 'peru', 'bolivia', 'paraguay', 'uruguay', 'chile', 'mexico',
    'cuba', 'brasil', 'estados', 'europa', 'africa', 'america', 'asia', 'extranjero', 'andalucia', 'cataluna',
    'galicia', 'asturias', 'aragon', 'extremadura', 'canarias', 'baleares', 'navarra', 'cantabria', 'euskadi',
    'castilla', 'valencia', 'comunidad', 'pais',
  ].map(fold),
);

function trimName(text: string, start: number, end: number): [number, number] {
  // Cortar en la primera palabra de cargo o servicio, y quitar partículas y puntuación finales.
  const s = text.slice(start, end);
  const re = /[^\s\u00a0]+/g;
  let cut = s.length;
  let first = true;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const f = fold(m[0]).replace(/[.,:;]/g, '');
    if (!first && (ROLE_STOP.has(f) || ROLE_SUFFIX.test(f))) {
      cut = m.index;
      break;
    }
    if (first && PARTICLES.has(f)) continue;
    first = false;
  }
  let out = s.slice(0, cut);
  for (;;) {
    const t = out
      .replace(/[,\s\u00a0]+$/, '')
      .replace(/(?:[ \t\u00a0]+(?:de|del|la|las|los|y|el|al|DE|DEL|LA|LAS|LOS|Y|EL|AL))+$/, '');
    if (t === out) break;
    out = t;
  }
  return [start, start + out.length];
}

/** ¿El nombre capturado es en realidad una sigla clínica o una palabra corriente sola? */
function nameRejected(value: string, rule: string): boolean {
  const words = value.split(/[\s\u00a0]+/).filter(Boolean);
  const sig = words.filter(w => !PARTICLES.has(fold(w)));
  if (sig.length === 0) return true;
  const f0 = fold(sig[0]!).replace(/[.]/g, '');
  if (ROLE_STOP.has(f0) || ROLE_SUFFIX.test(f0)) return true;
  if (sig.length === 1) {
    if (ACRONYM_STOP.has(f0)) return true;
    if (/^\p{Lu}{1,3}$/u.test(sig[0]!) && rule === 'firma') return true;
    if (rule === 'localidad-contexto' && BROAD_PLACES.has(f0)) return true;
  }
  return false;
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
      if (d.name) {
        [start, end] = trimName(text, start, end);
        if (end <= start || nameRejected(text.slice(start, end), d.rule)) continue;
      }
      spans.push({ start, end, category: d.category, priority: d.priority, rule: d.rule });
    }
  }
  spans.push(...detectAddresses(text));
  spans.push(...detectPostcodeTown(text));
  spans.push(...detectLowerStreets(text));
  if (options.centros) spans.push(...detectCentres(text));
  return spans;
}

// Tipo de vía + palabra completa + (partículas) + nombre en mayúscula. «c/12h» (cada 12 horas) no es una calle.
const STREET_RE = new RegExp(
  String.raw`${B}(?:C\/(?=${SP}*[\p{Lu}\d])|c\/(?=${SP}+\p{Lu})|(?:${cases(STREET_WORDS)})(?:(?<=\.)|(?![\p{L}])))(?=${SP}*(?:(?:de|del|la|las|los|el)${SP}+)*\p{Lu})`,
  'gu',
);

const NUMBER_PART = String.raw`(?:,|\s)\s*(?:n[º°o]\.?|N[º°O]\.?|núm\.?|num\.?|NÚM\.?|número|km\.?|KM\.?|Km\.?)?\s*(?:\d+(?:[.,]\d+)?[A-Za-z]?|s\/n|S\/N)`;

/** Direcciones: tipo de vía + nombre en mayúscula + número (y piso/puerta). */
export function detectAddresses(text: string): Span[] {
  const spans: Span[] = [];
  STREET_RE.lastIndex = 0;
  for (let m = STREET_RE.exec(text); m; m = STREET_RE.exec(text)) {
    const start = m.index;
    const after = start + m[0].length;
    const rest = text.slice(after, after + 100);
    const stop = rest.search(/[;:\n()]|\.(?:\s|$)(?!\s*\d)/);
    const segment = stop === -1 ? rest : rest.slice(0, stop);
    const num = new RegExp(
      String.raw`^(.*?${NUMBER_PART})(?:\s*,?\s*(?:\d{1,2}[º°ª]?\s*-?\s*[A-Za-z]?(?![\p{L}\p{N}])|(?:bajo|BAJO|Bajo|ático|ÁTICO|pta\.?|puerta|esc\.?|bloque|blq\.?|portal|planta|piso|izda\.?|dcha\.?|izq\.?|izqda\.?)[^,]*?)){0,3}(?:,${SP}*(?:\d{5}${SP}+)?${NAME_WORD}(?:${SP}+(?:${PARTICLE}${SP}+)*${NAME_WORD}){0,3}(?=${SP}*(?:[,.;)\n]|$|${SP}(?:donde|y|desde|hasta|con)\b)))?`,
      'u',
    ).exec(segment);
    let end: number;
    if (num && !/\d{3,}\s*(?:mg|ml|min|h|horas|días|dias|años)/i.test(num[0])) {
      end = after + num[0].replace(/[\s,]+$/, '').length;
    } else {
      // Sin número: el nombre de la vía (palabras en mayúscula inicial).
      const nm = new RegExp(String.raw`^${SP}*${NAME_SEQ}`, 'u').exec(segment);
      if (!nm) continue;
      const kw = fold(m[0]).trim();
      const strong = /^(c\/|calle|avda\.?|avenida|av\.|plaza|pza\.?|paseo|pº|urbanizacion|urb\.|carretera|ctra\.?|camino|barriada|bda\.?|travesia|glorieta|partida|paraje|cortijo|finca|diseminado)$/.test(kw);
      if (!strong) continue;
      end = after + nm[0].length;
    }
    spans.push({ start, end, category: 'DIRECCION', priority: PRIORITY.address, rule: 'direccion' });
  }
  return spans;
}

const STREET_LOWER_RE = new RegExp(
  String.raw`${B}(?:[Cc]\/|calle|Calle|CALLE|avda\.|Avda\.|AVDA\.|avenida|Avenida)${SP}*((?:[\p{L}'’.]+${SP}+){1,4}?)\d{1,4}[A-Za-z]?(?![\p{L}\p{N}])(?:${SP}*,?${SP}*\d{1,2}[º°ª]${SP}*[A-Za-z]?\.?(?:${SP}*(?:izq|izqda|izda|dcha|der)\.?)?)?`,
  'gu',
);

export function detectLowerStreets(text: string): Span[] {
  const spans: Span[] = [];
  STREET_LOWER_RE.lastIndex = 0;
  for (let m = STREET_LOWER_RE.exec(text); m; m = STREET_LOWER_RE.exec(text)) {
    const words = m[1]!.trim().split(/\s+/).map(w => fold(w));
    if (words.some(w => /^(de|del|la|los|las|el)$/.test(w)) && words.length === 1) continue;
    if (words.some(w => /^(cada|hace|durante|desde|hasta|unos|unas|mas|menos)$/.test(w))) continue;
    spans.push({ start: m.index, end: m.index + m[0].length, category: 'DIRECCION', priority: PRIORITY.address, rule: 'direccion-minusculas' });
  }
  return spans;
}

/** «29680 Estepona»: código postal español seguido de una localidad. */
export function detectPostcodeTown(text: string): Span[] {
  const spans: Span[] = [];
  const re = new RegExp(String.raw`(?<![\p{L}\p{N}.,/])((?:0[1-9]|[1-4]\d|5[0-2])\d{3})${SP}+(${NAME_WORD}(?:${SP}+(?:${PARTICLE}${SP}+)*${NAME_WORD}){0,3})`, 'gu');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const town = m[2]!;
    const f = fold(town.split(/\s+/)[0]!);
    if (AMBIGUOUS.has(f) || ROLE_STOP.has(f) || /^(ufc|ui|mg|ml|unidades|copias|pacientes|euros)$/.test(f)) continue;
    const cpStart = m.index;
    const townStart = m.index + m[0].length - town.length;
    spans.push({ start: cpStart, end: cpStart + m[1]!.length, category: 'CP', priority: PRIORITY.context, rule: 'cp-localidad' });
    spans.push({ start: townStart, end: townStart + town.length, category: 'LOCALIDAD', priority: PRIORITY.address, rule: 'cp-localidad' });
  }
  return spans;
}

const CENTRE_RE = new RegExp(
  String.raw`${B}(?:${cases(CENTRE_WORDS, { lower: false })})(?![\p{L}])((?:${SP}+(?:(?:de|del|la|las|los|y|el|DE|DEL|LA|LAS|LOS|Y|EL)${SP}+)*(?:${NAME_WORD}|${UP}\.(?:${UP}\.)*))+)`,
  'gu',
);

export function detectCentres(text: string): Span[] {
  const spans: Span[] = [];
  CENTRE_RE.lastIndex = 0;
  for (let m = CENTRE_RE.exec(text); m; m = CENTRE_RE.exec(text)) {
    const lead = fold(m[0]).replace(/\s+/g, ' ');
    if (/^(hospital|clinica|centro) de dia\b/.test(lead)) {
      // «Hospital de Día … del Hospital Comarcal X»: seguir buscando después.
      CENTRE_RE.lastIndex = m.index + 'hospital de dia'.length;
      continue;
    }
    // Palabras que siguen: en mayúsculas (texto todo en mayúsculas), solo con calificativo típico.
    const tail = m[1]!.trim().split(/[\s\u00a0]+/);
    const firstSig = tail.find(w => !PARTICLES.has(fold(w)));
    if (!firstSig) continue;
    const upperTail = firstSig === firstSig.toUpperCase();
    if (upperTail && firstSig.replace(/\./g, '').length > 4) {
      if (!CENTRE_QUALIFIERS.has(fold(firstSig).replace(/\./g, ''))) continue;
    } else if (upperTail) {
      if (!CENTRE_QUALIFIERS.has(fold(firstSig).replace(/\./g, ''))) continue; // «Clínica de ICC»
    }
    let s = m[0];
    s = s.replace(/(?:[ \t\u00a0]+(?:de|del|la|las|los|y|el|DE|DEL|LA|LAS|LOS|Y|EL))+$/u, '');
    // En mayúsculas, cortar en la primera palabra clínica corriente (DESDE, CON, POR…).
    const f = fold(s).replace(/\s+/g, ' ');
    if (GENERIC_CENTRE.test(f)) continue;
    if (/^(hospital|clinica)\s+de\s+dia\b/.test(f)) continue;
    spans.push({ start: m.index, end: m.index + s.length, category: 'CENTRO', priority: PRIORITY.centre, rule: 'centro' });
  }
  // «residencia geriátrica Los Olivos», «hospital comarcal Costa del Sol» (tipo en minúsculas).
  const lower = new RegExp(
    String.raw`${B}(?:residencia|hospital|centro de salud|centro de día|centro de dia)(?:${SP}+(?:geriátrica|geriatrica|de${SP}+mayores|de${SP}+ancianos|sociosanitari[oa]|asistid[oa]|privad[oa]|concertad[oa]|psiquiátric[oa]|comarcal|universitario|de${SP}+día|de${SP}+dia))*${SP}+((?:(?:de|del|la|las|los|el)${SP}+)*${UP}${LOW}+(?:${SP}+(?:${PARTICLE}${SP}+)*${NAME_WORD}){0,4})`,
    'gu',
  );
  for (let m = lower.exec(text); m; m = lower.exec(text)) {
    const name = m[1]!;
    const f0 = fold(name.split(/\s+/).find(w => !PARTICLES.has(fold(w))) ?? '');
    if (!f0 || ROLE_STOP.has(f0) || ROLE_SUFFIX.test(f0)) continue;
    const [, end] = trimName(text, m.index + m[0].length - name.length, m.index + m[0].length);
    spans.push({ start: m.index, end, category: 'CENTRO', priority: PRIORITY.centre, rule: 'centro-minusculas' });
  }
  return spans;
}
