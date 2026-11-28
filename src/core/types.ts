export type Category =
  | 'PACIENTE'
  | 'MEDICO'
  | 'PERSONA'
  | 'NHC'
  | 'DNI'
  | 'NSS'
  | 'TARJETA_SANITARIA'
  | 'COLEGIADO'
  | 'TELEFONO'
  | 'EMAIL'
  | 'URL'
  | 'DIRECCION'
  | 'LOCALIDAD'
  | 'CP'
  | 'FECHA_NACIMIENTO'
  | 'IBAN'
  | 'TARJETA_BANCARIA'
  | 'CENTRO'
  | 'ASEGURADORA'
  | 'IDENTIFICADOR'
  | 'DATO_PERSONAL';

/** Texto de sustitución de cada categoría. */
export const TAG: Record<Category, string> = {
  PACIENTE: 'PACIENTE',
  MEDICO: 'MÉDICO',
  PERSONA: 'PERSONA',
  NHC: 'Nº HISTORIA',
  DNI: 'DNI',
  NSS: 'Nº SEGURIDAD SOCIAL',
  TARJETA_SANITARIA: 'TARJETA SANITARIA',
  COLEGIADO: 'Nº COLEGIADO',
  TELEFONO: 'TELÉFONO',
  EMAIL: 'EMAIL',
  URL: 'URL',
  DIRECCION: 'DIRECCIÓN',
  LOCALIDAD: 'LOCALIDAD',
  CP: 'CÓDIGO POSTAL',
  FECHA_NACIMIENTO: 'FECHA DE NACIMIENTO',
  IBAN: 'IBAN',
  TARJETA_BANCARIA: 'TARJETA BANCARIA',
  CENTRO: 'CENTRO SANITARIO',
  ASEGURADORA: 'ASEGURADORA',
  IDENTIFICADOR: 'IDENTIFICADOR',
  DATO_PERSONAL: 'DATO PERSONAL',
};

/** Un párrafo (o celda sin párrafos) del documento, en orden. */
export interface Block {
  text: string;
  /** Posición dentro de una tabla, si el bloque está en una. */
  cell?: { table: number; row: number; col: number; line: number };
}

/** Tramo a sustituir dentro de un bloque. */
export interface Span {
  start: number;
  end: number;
  category: Category;
  /** Mayor prioridad gana cuando dos tramos se solapan. */
  priority: number;
  /** Regla que lo produjo (para el resumen y las pruebas, nunca el valor). */
  rule: string;
}

/** Valor sensible encontrado, para propagarlo y para el control de fugas. */
export interface Entity {
  category: Category;
  value: string;
  /** Cómo se busca en el resto del texto ('name', 'id', 'date', 'address', 'exact', 'none'). */
  propagate: 'name' | 'exact' | 'date' | 'id' | 'address' | 'none';
}

export interface Options {
  /** Sustituir nombres de hospitales, clínicas y centros. */
  centros: boolean;
  /** Sustituir la aseguradora (etiqueta «Compañía»). */
  aseguradora: boolean;
  /** Sustituir URLs. */
  urls: boolean;
}

export const DEFAULT_OPTIONS: Options = {
  centros: true,
  aseguradora: false,
  urls: true,
};

export interface Replacement {
  block: number;
  start: number;
  end: number;
  text: string;
  category: Category;
}

export interface AnonymizationResult {
  replacements: Replacement[];
  /** Recuento por categoría (para el resumen al usuario). */
  counts: Partial<Record<Category, number>>;
  /** Valores sensibles detectados (solo en memoria, nunca se registran). */
  entities: Entity[];
  /** Celdas de etiquetas cuya columna de valores es la siguiente (para el texto plano). */
  labelColumns: CellRef[];
  warnings: string[];
}

export interface CellRef {
  table: number;
  row: number;
  col: number;
}
