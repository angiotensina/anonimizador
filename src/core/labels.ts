import { fold, squash } from './fold';
import type { Category } from './types';

/** Cómo se busca el valor de una etiqueta en el resto del documento. */
export type Propagation = 'name' | 'exact' | 'date' | 'id' | 'address' | 'none';

export interface LabelRule {
  id: string;
  /** Se compara con la etiqueta plegada, sin espacios sobrantes ni «:» final. */
  re: RegExp;
  /** null: el valor se conserva (p. ej. «Sexo»). */
  category: Category | null;
  propagate: Propagation;
  /**
   * Comprueba que el valor tiene la forma esperada. Sirve para detectar que
   * las columnas de etiquetas y valores están desalineadas.
   */
  expect?: (value: string) => boolean;
}

const N = String.raw`n\s*[º°o.]*\s*`; // «Nº», «N.º», «No», «N°»

const isDate = (v: string) =>
  /^\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}$/.test(v) ||
  /^\d{1,2}\s+de\s+\p{L}+\s+de\s+\d{4}$/u.test(fold(v));

const isSex = (v: string) =>
  /^(masculino|femenino|varon|mujer|hombre|h|m|v|f|otro|no binario|indeterminado|desconocido)$/.test(
    fold(v),
  );

const isIdLike = (v: string) => /^[a-z0-9][a-z0-9 ./-]{2,}$/i.test(v) && /\d/.test(v);

const isEmail = (v: string) => /@/.test(v);

const isPhone = (v: string) => (v.match(/\d/g) ?? []).length >= 9;

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'e']);

/** Palabras que delatan una frase clínica y no un nombre («Paciente: varón de 76 años…»). */
const NARRATIVE = new Set([
  'varon', 'mujer', 'hombre', 'nino', 'nina', 'anos', 'ano', 'edad', 'meses', 'dias', 'con', 'que', 'sin', 'por',
  'para', 'refiere', 'acude', 'presenta', 'paciente', 'se', 'el', 'en', 'a', 'al', 'un', 'una', 'su', 'sus', 'es',
  'no', 'consta', 'aporta', 'desconocido', 'desconocida', 'pendiente', 'remitido', 'remitida', 'derivado',
  'derivada', 'ingresa', 'ingresado', 'ingresada', 'tras', 'segun', 'cuadro', 'antecedentes', 'diagnostico',
]);

/** ¿Parece un nombre de persona? (sin cifras, pocas palabras, sin vocabulario clínico). */
export function looksLikeName(v: string): boolean {
  const s = squash(v.replace(/^(dra?|sra?|srta|dña|dª|don|doña)\.?\s+/i, '')).replace(/[.;]+$/, '');
  if (!s || /\d/.test(s)) return false;
  const words = s.split(/[\s,]+/).filter(Boolean);
  if (words.length === 0 || words.length > 7) return false;
  for (const w of words) {
    const f = fold(w);
    if (PARTICLES.has(f)) continue;
    if (!/^[\p{L}][\p{L}'’.-]*$/u.test(w)) return false;
    if (NARRATIVE.has(f)) return false;
  }
  return true;
}

export const LABEL_RULES: LabelRule[] = [
  {
    id: 'nhc',
    re: new RegExp(
      String.raw`^((${N})?(de\s+)?historia(\s+clinica)?(\s+${N})?|n\.?\s*h\.?\s*c\.?|nhc|historial)$`,
    ),
    category: 'NHC',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'paciente',
    re: /^(nombre|nombre y apellidos|nombre completo|apellidos y nombre|apellidos,? nombre|apellidos|paciente|nombre del paciente|nombre paciente)$/,
    category: 'PACIENTE',
    propagate: 'name',
    expect: looksLikeName,
  },
  {
    id: 'fnac',
    re: /^(fecha de nacimiento|fecha nacimiento|fecha nac\.?|f\.?\s*nac(imiento)?\.?|f\.?\s*de\s+nac(imiento)?\.?|nacimiento|nacido el|nacida el)$/,
    category: 'FECHA_NACIMIENTO',
    propagate: 'date',
    expect: isDate,
  },
  { id: 'sexo', re: /^(sexo|genero)$/, category: null, propagate: 'none', expect: isSex },
  {
    id: 'compania',
    re: /^(compania|aseguradora|mutua|mutualidad|entidad|entidad aseguradora|financiador|regimen|cobertura)$/,
    category: 'ASEGURADORA',
    propagate: 'exact',
    expect: v => !/\d/.test(v) && squash(v).split(' ').length <= 5,
  },
  {
    id: 'direccion',
    re: /^(direccion|domicilio|direccion postal|domicilio habitual|residencia)$/,
    category: 'DIRECCION',
    propagate: 'address',
  },
  {
    id: 'dni',
    re: /^(dni|nif|nie|d\.?\s*n\.?\s*i\.?|dni\s*\/\s*nif|nif\s*\/\s*nie|dni\s*\/\s*nie|documento|documento de identidad|pasaporte|dni\/pasaporte)$/,
    category: 'DNI',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'email',
    re: /^(e-?\s*mail|correo|correo electronico|email)$/,
    category: 'EMAIL',
    propagate: 'exact',
    expect: isEmail,
  },
  {
    id: 'telefono',
    re: /^(telefono|telefonos|tlf\.?|tlfno\.?|tfno\.?|tf\.?|tel\.?|movil|telefono movil|telefono de contacto|telf\.?)$/,
    category: 'TELEFONO',
    propagate: 'id',
    expect: isPhone,
  },
  {
    id: 'medico',
    re: /^(realizado por(\s+(el\s+|la\s+)?dra?\.?)?|medico|medica|medico responsable|facultativo|facultativa|dr\.?|dra\.?|firmado por|firma|atendido por|solicitado por|remitido por|medico solicitante|medico de familia)$/,
    category: 'MEDICO',
    propagate: 'name',
    expect: looksLikeName,
  },
  {
    id: 'fecha',
    re: /^(fecha|fecha del informe|fecha informe|fecha de informe|fecha de consulta|fecha consulta|fecha de visita|fecha de ingreso|fecha de alta|fecha de la consulta)$/,
    category: null,
    propagate: 'none',
    expect: isDate,
  },
  { id: 'edad', re: /^edad$/, category: null, propagate: 'none', expect: v => /^\d{1,3}(\s*(anos|a|meses))?$/.test(fold(v)) },
  {
    id: 'nss',
    re: new RegExp(
      String.raw`^((${N})?(de\s+)?(afiliacion|seguridad social|nss|nuss|n\.?\s*s\.?\s*s\.?)|n\s*[º°o.]*\s*(de\s+)?afiliacion a la seguridad social)$`,
    ),
    category: 'NSS',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'tarjeta',
    re: new RegExp(String.raw`^(cip|cip autonomico|cip sns|tarjeta sanitaria|tis|tsi|(${N})?(de\s+)?tarjeta( sanitaria)?)$`),
    category: 'TARJETA_SANITARIA',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'localidad',
    re: /^(localidad|poblacion|municipio|ciudad|lugar de nacimiento|provincia|pais de nacimiento)$/,
    category: 'LOCALIDAD',
    propagate: 'exact',
  },
  { id: 'cp', re: /^(c\.?\s*p\.?|codigo postal|cod\.? postal)$/, category: 'CP', propagate: 'id' },
  {
    id: 'colegiado',
    re: new RegExp(String.raw`^((${N})?(de\s+)?colegiado(\s+${N}|\s+num\.?)?|n\s*[º°o.]*\s*col\.?|col\.?)$`),
    category: 'COLEGIADO',
    propagate: 'id',
    expect: isIdLike,
  },
];

/** Normaliza el texto de una posible etiqueta para compararlo con las reglas. */
export function normalizeLabel(text: string): string {
  return squash(fold(text)).replace(/\s*:+\s*$/, '').trim();
}

export function matchLabel(text: string): LabelRule | null {
  const norm = normalizeLabel(text);
  if (!norm || norm.length > 60) return null;
  for (const rule of LABEL_RULES) if (rule.re.test(norm)) return rule;
  return null;
}
