import { fold, squash } from './fold';
import { PARTICLES } from './names';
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

const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';

export const isDate = (v: string) =>
  /^\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}(\s*\(.*\))?$/.test(v) ||
  /^\d{4}-\d{2}-\d{2}$/.test(v) ||
  new RegExp(String.raw`^\d{1,2}\s+(de\s+)?(${MONTHS})\s+(de\s+|del\s+)?\d{2,4}(\s*\(.*\))?$`).test(fold(v));

const isSex = (v: string) =>
  /^(masculino|femenino|varon|mujer|hombre|h|m|v|f|otro|no binario|indeterminado|desconocido)$/.test(fold(v));

const isIdLike = (v: string) => /^[a-z0-9][a-z0-9 ./\-]{2,}$/i.test(v) && /\d/.test(v);

const isEmail = (v: string) => /@/.test(v);

const isPhone = (v: string) => (v.match(/\d/g) ?? []).length >= 9;

/** Valores que dicen que no hay dato («NO CONSTA», «—»): cuadran con cualquier etiqueta. */
export const isPlaceholder = (v: string) =>
  /^(no consta|no aporta|no tiene|desconocido|desconocida|ninguno|ninguna|n\/?a|s\/d|-+|—|–|\.+|\*+|x+)$/.test(fold(squash(v)));

/** Palabras que delatan una frase clínica y no un nombre («Paciente: varón de 76 años…»). */
const NARRATIVE = new Set([
  'varon', 'mujer', 'hombre', 'nino', 'nina', 'anos', 'ano', 'edad', 'meses', 'dias', 'con', 'que', 'sin', 'por',
  'para', 'refiere', 'acude', 'presenta', 'paciente', 'se', 'en', 'a', 'un', 'una', 'su', 'sus', 'es',
  'no', 'consta', 'aporta', 'desconocido', 'desconocida', 'pendiente', 'remitido', 'remitida', 'derivado',
  'derivada', 'ingresa', 'ingresado', 'ingresada', 'tras', 'segun', 'cuadro', 'antecedentes', 'diagnostico',
]);

/** Servicios y unidades: «Solicitado por: Medicina Interna» no es una persona. */
const DEPARTMENT = new Set([
  'medicina', 'interna', 'servicio', 'unidad', 'urgencias', 'urgencia', 'atencion', 'primaria', 'especializada',
  'consulta', 'consultas', 'planta', 'hospital', 'centro', 'salud', 'cirugia', 'general', 'digestiva', 'familia',
  'familiar', 'comunitaria', 'equipo', 'area', 'departamento', 'seccion', 'hospitalizacion', 'uci', 'uvi', 'reanimacion',
  'quirofano', 'rehabilitacion', 'enfermeria', 'medico', 'medica', 'facultativo', 'mutua', 'compania', 'clinica',
  'laboratorio', 'radiodiagnostico', 'farmacia', 'paliativos', 'domiciliaria', 'trabajo', 'social', 'admision',
  'archivo', 'centralita', 'dia', 'cma', 'mayor', 'ambulatoria', 'externas', 'guardia', 'residencia',
]);

const DEPARTMENT_SUFFIX = /(logia|iatria|grafia|scopia|terapia|cirugia|medicina|ologico|ologica|enteral)$/;

/** ¿Parece un nombre de persona? (sin cifras, pocas palabras, sin vocabulario clínico ni de servicios). */
export function looksLikeName(v: string): boolean {
  const s = squash(v.replace(/^[:\-–\s]+/, '').replace(/^(dra?|sra?|srta|dña|d\.?ª|don|doña)\.?\s+/i, '')).replace(/[.;]+$/, '');
  if (!s || /\d/.test(s)) return false;
  const words = s.split(/[\s,]+/).filter(Boolean);
  const sig = words.filter(w => !PARTICLES.has(fold(w)));
  if (sig.length === 0 || sig.length > 7 || words.length > 12) return false;
  for (const w of sig) {
    const f = fold(w).replace(/[.']/g, '');
    if (!/^[\p{L}][\p{L}'’.\-ª]*$/u.test(w)) return false;
    if (NARRATIVE.has(f) || DEPARTMENT.has(f) || DEPARTMENT_SUFFIX.test(f)) return false;
  }
  return true;
}

const ID_WORDS =
  'episodio|peticion|muestra|informe|estudio|registro|autorizacion|siniestro|poliza|expediente|ingreso|orden|solicitud|caso|accession|acceso|prueba|volante|asistencia|atencion|proceso|documento';

export const LABEL_RULES: LabelRule[] = [
  {
    id: 'nhc',
    re: new RegExp(
      String.raw`^((${N})?(de\s+)?historia(\s+clinica)?(\s+${N})?|n\.?\s*h\.?\s*c\.?|nhc|h\.\s*c\.|historial|n\s*[º°o.]*\s*hc)$`,
    ),
    category: 'NHC',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'paciente',
    re: /^(nombre|nombre y apellidos|nombre completo|apellidos y nombre|apellidos,? nombre|apellidos|paciente|nombre del paciente|nombre paciente|nombre de la paciente|usuario|usuaria)$/,
    category: 'PACIENTE',
    propagate: 'name',
    expect: looksLikeName,
  },
  {
    id: 'fnac',
    re: /^(fecha de nacimiento|fecha nacimiento|fecha nac\.?|f\.?\s*nac(imiento)?\.?|fec\.?\s*nac\.?|f\.?\s*de\s+nac(imiento)?\.?|nacimiento|nacido el|nacida el|f\.\s*n\.)$/,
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
    expect: v => !/\d{4,}/.test(v) && squash(v).split(' ').length <= 6,
  },
  {
    id: 'direccion',
    re: /^(direccion|domicilio|direccion postal|domicilio habitual|residencia|domicilio actual|reside en|vive en)$/,
    category: 'DIRECCION',
    propagate: 'address',
  },
  {
    id: 'dni',
    re: /^(dni|nif|nie|d\.?\s*n\.?\s*i\.?|n\.?\s*i\.?\s*f\.?|n\.?\s*i\.?\s*e\.?|dni\s*\/\s*nif|nif\s*\/\s*nie|dni\s*\/\s*nie|dni\s*\/\s*pasaporte|documento|documento de identidad|pasaporte|n\s*[º°o.]*\s*(de\s+)?pasaporte)$/,
    category: 'DNI',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'email',
    re: /^(e-?\s*mail|correo|correo electronico|email|e-mail de contacto|correo de contacto)$/,
    category: 'EMAIL',
    propagate: 'exact',
    expect: isEmail,
  },
  {
    id: 'telefono',
    re: /^(telefono|telefonos|tlf\.?|tlfno\.?|tfno\.?|tf\.?|tel\.?|movil|telefono movil|telefono de contacto|telf\.?|tel\.?\s*contacto|fax|telefono fijo)$/,
    category: 'TELEFONO',
    propagate: 'id',
    expect: isPhone,
  },
  {
    id: 'medico',
    re: /^(realizado por(\s+(el\s+|la\s+)?dra?\.?)?|medico|medica|medico responsable|facultativo|facultativa|dr\.?|dra\.?|firmado por|firma|atendido por|atendida por|solicitado por|remitido por|derivado por|medico solicitante|medico de familia|medico de cabecera|medico de atencion primaria|map|revisado por|validado por|supervisado por|informado por|mir|residente|adjunto|medico adjunto|firmado electronicamente por|firmado digitalmente por|especialista)$/,
    category: 'MEDICO',
    propagate: 'name',
    expect: looksLikeName,
  },
  {
    id: 'personal',
    re: /^(enfermera|enfermero|enfermeria|due|d\.u\.e\.|due responsable|enfermera responsable|enfermero responsable|enfermera gestora|enfermero gestor|trabajadora social|trabajador social|fisioterapeuta|auxiliar|tcae|psicologa|psicologo|matrona|persona de contacto|contacto|familiar|familiar de contacto|cuidador|cuidadora|cuidador principal|cuidadora principal|acompanante|tutor|tutora|tutor legal|representante|representante legal|padre|madre|conyuge|esposo|esposa|pareja|hijo|hija|testigo)$/,
    category: 'PERSONA',
    propagate: 'name',
    expect: looksLikeName,
  },
  {
    id: 'fecha',
    re: /^(fecha|fecha del informe|fecha informe|fecha de informe|fecha de consulta|fecha consulta|fecha de visita|fecha de ingreso|fecha de alta|fecha de la consulta|fecha de emision)$/,
    category: null,
    propagate: 'none',
    expect: isDate,
  },
  { id: 'edad', re: /^edad$/, category: null, propagate: 'none', expect: v => /^\d{1,3}(\s*(anos|a\.?|meses))?$/.test(fold(v)) },
  {
    id: 'nss',
    re: new RegExp(
      String.raw`^((${N})?(de\s+)?(afiliacion|seguridad social|nss|nuss|naf|n\.?\s*s\.?\s*s\.?)(\s+ss)?|n\s*[º°o.]*\s*(de\s+)?afiliacion a la seguridad social|n\s*[º°o.]*\s*afiliacion\s+ss)$`,
    ),
    category: 'NSS',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'tarjeta',
    re: new RegExp(String.raw`^(cip|cip autonomico|cip sns|cip-sns|tarjeta sanitaria|tis|tsi|(${N})?(de\s+)?tarjeta( sanitaria| individual sanitaria)?|codigo de identificacion personal)$`),
    category: 'TARJETA_SANITARIA',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'localidad',
    re: /^(localidad|poblacion|municipio|ciudad|lugar de nacimiento|provincia|pais de nacimiento|lugar de residencia|natural de)$/,
    category: 'LOCALIDAD',
    propagate: 'exact',
  },
  { id: 'cp', re: /^(c\.?\s*p\.?|codigo postal|cod\.? postal)$/, category: 'CP', propagate: 'id' },
  {
    id: 'colegiado',
    re: new RegExp(String.raw`^((${N})?(de\s+)?colegiad[oa](\s+${N}|\s+num\.?)?|n\s*[º°o.]*\s*col\.?|num\.?\s*col\.?|colegiad[oa]\s+num\.?)$`),
    category: 'COLEGIADO',
    propagate: 'id',
    expect: isIdLike,
  },
  {
    id: 'identificador',
    re: new RegExp(String.raw`^((${N}|numero\s+)?(de\s+|del\s+)?(${ID_WORDS})(\s+${N})?|ref\.?|referencia|codigo|id|id paciente|csv|codigo seguro de verificacion|localizador)$`),
    category: 'IDENTIFICADOR',
    propagate: 'id',
    expect: v => isIdLike(v) && !isDate(v),
  },
];

/** Normaliza el texto de una posible etiqueta para compararlo con las reglas. */
export function normalizeLabel(text: string): string {
  return squash(fold(text))
    .replace(/^(?:\[\d+\]|\(\d+\)|\d+[.)]|[-•·*▪◦])\s*/, '')
    .replace(/\((?:s|as|es|os)\)/g, '')
    .replace(/\s*:+\s*$/, '')
    .trim();
}

export function matchLabel(text: string): LabelRule | null {
  const norm = normalizeLabel(text);
  if (!norm || norm.length > 60) return null;
  for (const rule of LABEL_RULES) if (rule.re.test(norm)) return rule;
  return null;
}
