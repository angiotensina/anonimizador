import { detectGeneric, PRIORITY } from './detectors';
import { escapeRegExp, fold, isUpperLetter, squash } from './fold';
import { isDate, isPlaceholder, looksLikeName, matchLabel, type LabelRule } from './labels';
import { AMBIGUOUS, nameWords, namePatterns, PARTICLES } from './names';
import {
  DEFAULT_OPTIONS,
  TAG,
  type AnonymizationResult,
  type Block,
  type Category,
  type CellRef,
  type Entity,
  type Options,
  type Replacement,
  type Span,
} from './types';

export interface Pattern {
  category: Category;
  priority: number;
  re: RegExp; // sobre el texto plegado
  caseCheck: boolean; // exigir mayúscula inicial en el original
  /** Exigir mayúscula inicial en cada palabra de la coincidencia. */
  everyWord?: boolean;
  /** Palabra suelta: no se aplica dentro de bloques escritos en mayúsculas. */
  single: boolean;
  rule: string;
}

const PERSON_CATS = new Set<Category>(['PACIENTE', 'MEDICO', 'PERSONA']);

/** ¿Bloque escrito casi entero en mayúsculas (listas de diagnósticos, títulos)? */
export function isUpperText(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 12) return false;
  const upper = letters.filter(c => c === c.toUpperCase() && c !== c.toLowerCase()).length;
  return upper / letters.length > 0.85;
}

/**
 * Anonimiza una lista de bloques (párrafos) y devuelve las sustituciones a
 * aplicar. No modifica los bloques.
 */
export function anonymize(blocks: Block[], options: Options = DEFAULT_OPTIONS): AnonymizationResult {
  const spans: Span[][] = blocks.map(() => []);
  const found: Entity[] = [];
  const warnings: string[] = [];
  const labelColumns: CellRef[] = [];
  const labelBlocks = new Set<number>();

  const effectiveCategory = (rule: LabelRule): Category | null => {
    if (rule.category === 'ASEGURADORA' && !options.aseguradora) return null;
    return rule.category;
  };

  const addValue = (blockIdx: number, start: number, end: number, rule: LabelRule, cat: Category | null) => {
    const text = blocks[blockIdx]!.text;
    // Recortar espacios, tabuladores y un «:» o guion inicial («Nombre | : JUAN…»).
    while (start < end && /[\s\u00a0:\-–]/.test(text[start]!)) start++;
    while (end > start && /[\s\u00a0]/.test(text[end - 1]!)) end--;
    if (end <= start || cat === null) return;
    const value = text.slice(start, end);
    if (isPlaceholder(value)) return;
    spans[blockIdx]!.push({ start, end, category: cat, priority: PRIORITY.label, rule: `etiqueta:${rule.id}` });
    found.push({ category: cat, value, propagate: rule.propagate });
  };

  // 1a. Tablas «etiquetas | valores» (una línea por dato, en columnas contiguas).
  const cells = new Map<string, number[]>();
  const rows = new Map<string, Set<number>>();
  blocks.forEach((b, i) => {
    if (!b.cell) return;
    const key = `${b.cell.table}:${b.cell.row}:${b.cell.col}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(i);
    const rk = `${b.cell.table}:${b.cell.row}`;
    if (!rows.has(rk)) rows.set(rk, new Set());
    rows.get(rk)!.add(b.cell.col);
  });
  for (const list of cells.values()) list.sort((a, b) => blocks[a]!.cell!.line - blocks[b]!.cell!.line);

  // Una «línea» es un párrafo de la celda, o un tramo entre saltos <br> si la celda de
  // etiquetas los usa para separar datos.
  interface Line {
    block: number;
    start: number;
    end: number;
  }
  const lineText = (l: Line) => blocks[l.block]!.text.slice(l.start, l.end);
  const isBlank = (l: Line) => squash(lineText(l)) === '';
  const cellLines = (key: string, split: boolean): Line[] => {
    const out: Line[] = [];
    for (const b of cells.get(key) ?? []) {
      const t = blocks[b]!.text;
      if (!split) {
        out.push({ block: b, start: 0, end: t.length });
        continue;
      }
      let pos = 0;
      for (const part of t.split('\n')) {
        out.push({ block: b, start: pos, end: pos + part.length });
        pos += part.length + 1;
      }
    }
    return out;
  };
  const onlyColon = (lines: Line[]) =>
    lines.length > 0 && lines.every(l => /^[\s :]*$/.test(lineText(l))) && lines.some(l => lineText(l).includes(':'));

  // Tablas con al menos una etiqueta de dato personal («Fecha | Vacuna | Dosis» no es una cabecera).
  const sensitiveTables = new Set<number>();
  blocks.forEach(b => {
    if (!b.cell) return;
    for (const part of b.text.split('\n')) {
      const r = matchLabel(part);
      if (r && r.category !== null) sensitiveTables.add(b.cell.table);
    }
  });

  for (const [rk, colSet] of rows) {
    const [table, row] = rk.split(':').map(Number) as [number, number];
    const cols = [...colSet].sort((a, b) => a - b);
    for (const col of cols) {
      const labelKey = `${table}:${row}:${col}`;
      const labelBlockIds = cells.get(labelKey) ?? [];
      if (labelBlockIds.length === 0 || labelBlocks.has(labelBlockIds[0]!)) continue;
      const split = labelBlockIds.some(b => blocks[b]!.text.split('\n').filter(p => matchLabel(p)).length >= 2);
      const labelLines = cellLines(labelKey, split);
      // Columna de «:» entre etiqueta y valor: el valor está en la siguiente.
      let valueCol = col + 1;
      if (onlyColon(cellLines(`${table}:${row}:${valueCol}`, split))) {
        (cells.get(`${table}:${row}:${valueCol}`) ?? []).forEach(b => labelBlocks.add(b));
        valueCol++;
      }
      if (!colSet.has(valueCol)) continue;
      const valueLines = cellLines(`${table}:${row}:${valueCol}`, split);
      const rules = labelLines.map(l => matchLabel(lineText(l)));
      const nonEmpty = labelLines.filter(l => !isBlank(l));
      const labeled = rules.filter(Boolean).length;
      // Hace falta al menos una etiqueta de dato personal («Fecha | Vacuna | Dosis» no es una cabecera).
      if (labeled === 0 || labeled < nonEmpty.length * 0.5 || !sensitiveTables.has(table)) continue;

      const tryAlign = (labels: Line[], values: Line[], ruleOf: (i: number) => LabelRule | null) => {
        const pairs: Array<[LabelRule, Line | undefined]> = [];
        for (let i = 0; i < labels.length; i++) {
          const rule = ruleOf(i);
          if (rule) pairs.push([rule, values[i]]);
        }
        const ok = pairs.every(([rule, vl]) => {
          const v = vl === undefined ? '' : squash(lineText(vl)).replace(/^[:\-–]\s*/, '');
          return v === '' || isPlaceholder(v) || !rule.expect || rule.expect(v);
        });
        return ok ? pairs : null;
      };

      let pairs = tryAlign(labelLines, valueLines, i => rules[i] ?? null);
      for (let shift = 1; !pairs && shift < valueLines.length && isBlank(valueLines[shift - 1]!); shift++) {
        pairs = tryAlign(labelLines, valueLines.slice(shift), i => rules[i] ?? null);
      }
      if (!pairs) {
        const ne = labelLines.filter(l => !isBlank(l));
        const nv = valueLines.filter(l => !isBlank(l));
        pairs = tryAlign(ne, nv, i => matchLabel(lineText(ne[i]!)));
      }
      // Una sola etiqueta y varias líneas de valor (dirección en dos líneas): todas son el valor.
      const singleLabel = nonEmpty.length === 1 && rules.filter(Boolean).length === 1;
      labelBlockIds.forEach(b => labelBlocks.add(b));
      valueLines.forEach(l => labelBlocks.add(l.block));
      labelColumns.push({ table, row, col });
      const used = new Set<Line>();
      if (pairs) {
        for (const [rule, vl] of pairs) {
          if (vl === undefined) continue;
          used.add(vl);
          addValue(vl.block, vl.start, vl.end, rule, effectiveCategory(rule));
        }
        // Valores sobrantes (sin etiqueta) en una tabla de datos: también fuera.
        const only = pairs.length === 1 ? pairs[0]![0] : null;
        for (const vl of valueLines) {
          if (used.has(vl) || isBlank(vl)) continue;
          if (singleLabel && only) addValue(vl.block, vl.start, vl.end, only, effectiveCategory(only));
          else spans[vl.block]!.push({ start: vl.start, end: vl.end, category: 'DATO_PERSONAL', priority: PRIORITY.label, rule: 'tabla-sobrante' });
        }
      } else {
        warnings.push('Una tabla de datos no está alineada: se han ocultado todos sus valores.');
        for (const vl of valueLines) {
          if (isBlank(vl)) continue;
          spans[vl.block]!.push({ start: vl.start, end: vl.end, category: 'DATO_PERSONAL', priority: PRIORITY.label, rule: 'tabla-desalineada' });
          // Solo se buscan en el resto del texto los valores con forma de nombre o de identificador.
          const v = squash(lineText(vl)).replace(/^[:\-–]\s*/, '');
          if (looksLikeName(v) && /[\s,]/.test(v)) found.push({ category: 'PACIENTE', value: v, propagate: 'name' });
          else if (/\d{4,}/.test(v) && !isDate(v)) found.push({ category: 'DATO_PERSONAL', value: v, propagate: 'id' });
        }
      }
    }
  }

  // 1b. «Etiqueta: valor» o «Etiqueta<tab>valor» dentro de un párrafo, también varias
  // separadas por tabuladores («Sexo: Mujer<tab>Domicilio: …»).
  blocks.forEach((b, i) => {
    if (labelBlocks.has(i)) return;
    const text = b.text;
    const segs: Array<{ start: number; end: number }> = [];
    const sepRe = /\t+|\n|[\u00a0 ]{3,}/g;
    let last = 0;
    for (let m = sepRe.exec(text); m; m = sepRe.exec(text)) {
      segs.push({ start: last, end: m.index });
      last = m.index + m[0].length;
    }
    segs.push({ start: last, end: text.length });
    for (let k = 0; k < segs.length; k++) {
      const seg = segs[k]!;
      const s = text.slice(seg.start, seg.end);
      if (!s.trim()) continue;
      const colon = /^([^:\n]{1,60}?):[ \u00a0]*/.exec(s);
      let rule: LabelRule | null = null;
      let vStart = 0;
      let vEnd = 0;
      if (colon && (rule = matchLabel(colon[1]!))) {
        vStart = seg.start + colon[0].length;
        vEnd = seg.end;
        if (vEnd <= vStart && k + 1 < segs.length) {
          // «Etiqueta:<tab>valor»
          vStart = segs[k + 1]!.start;
          vEnd = segs[k + 1]!.end;
          k++;
        }
      } else if ((rule = matchLabel(s)) && k + 1 < segs.length && k === 0) {
        vStart = segs[k + 1]!.start;
        vEnd = segs[k + 1]!.end;
        k++;
      } else continue;
      if (!rule) continue;
      // El valor acaba donde acaba el dato: en una frase, no se lleva el resto del párrafo.
      const raw = text.slice(vStart, vEnd);
      const honor = /^[\s\u00a0]*(?:(?:Dra?|Sra?|Srta|Dña|D\.?ª|Don|Doña)\.?[\s\u00a0]+)?/.exec(raw)![0].length;
      const rest = raw.slice(honor);
      let len = rest.length;
      if (rule.propagate === 'name') {
        const stop = rest.search(/[;(]|\.(?=\s+\p{Lu}\p{Ll})|,\s+(?=\p{Ll})|\s+(?:y|e|con|que|de\s+\d)\s/u);
        if (stop !== -1) len = stop;
      } else if (rule.propagate !== 'address') {
        const stop = rest.search(/[;(]|,\s|\.(?:\s|$)/);
        if (stop !== -1) len = stop;
      }
      const value = rest.slice(0, len);
      if (isPlaceholder(value)) continue;
      if ((rule.propagate === 'name' || rule.propagate === 'id' || rule.propagate === 'date') && rule.expect && !rule.expect(squash(value))) {
        continue;
      }
      addValue(i, vStart + honor, vStart + honor + len, rule, effectiveCategory(rule));
    }
  });

  // 2. Patrones de propagación a partir de los valores encontrados.
  const patterns = buildPatterns(found);

  // 3 y 4. Detectores genéricos y propagación en todos los bloques.
  blocks.forEach((b, i) => {
    const folded = fold(b.text);
    const upper = isUpperText(b.text);
    spans[i]!.push(...detectGeneric(b.text, options));
    for (const p of patterns) {
      if (p.single && upper) continue;
      p.re.lastIndex = 0;
      for (let m = p.re.exec(folded); m; m = p.re.exec(folded)) {
        if (m[0].length === 0) {
          p.re.lastIndex++;
          continue;
        }
        if (p.caseCheck && !isUpperLetter(b.text[m.index])) continue;
        if (p.everyWord && !everyWordCapitalized(b.text.slice(m.index, m.index + m[0].length))) continue;
        spans[i]!.push({ start: m.index, end: m.index + m[0].length, category: p.category, priority: p.priority, rule: p.rule });
      }
    }
  });

  // 5. Resolver solapamientos, extender nombres a las palabras contiguas del mismo nombre y unir.
  const persons = personIndex(found);
  const resolved = spans.map((list, i) => {
    const text = blocks[i]!.text;
    const r = resolveOverlaps(list);
    extendPersons(text, r, persons);
    return mergeAdjacent(text, resolveOverlaps(r));
  });

  // Reetiquetar «Sr. X» si X es el paciente o un médico ya conocido.
  resolved.forEach((list, i) => {
    for (const s of list) {
      if (s.category !== 'PERSONA' && s.category !== 'MEDICO') continue;
      const words = wordsOf(blocks[i]!.text.slice(s.start, s.end));
      for (const [cat, toks] of persons) {
        if (cat === s.category) continue;
        if (words.some(w => toks.has(w))) {
          if (s.category === 'MEDICO' && cat !== 'PACIENTE') continue;
          s.category = cat;
          break;
        }
      }
    }
  });

  // 6. Numerar personas distintas de la misma categoría.
  const keys = new Map<Category, string[]>();
  const keyOf = (cat: Category, text: string) => {
    const ws = wordsOf(text);
    const list = keys.get(cat) ?? [];
    for (const k of list) if (ws.some(w => k.split(' ').includes(w))) return list.indexOf(k);
    list.push(ws.join(' '));
    keys.set(cat, list);
    return list.length - 1;
  };
  const numbered: Array<Array<Span & { n: number }>> = resolved.map((list, i) =>
    list.map(s => ({ ...s, n: PERSON_CATS.has(s.category) ? keyOf(s.category, blocks[i]!.text.slice(s.start, s.end)) : 0 })),
  );

  const replacements: Replacement[] = [];
  const counts: Partial<Record<Category, number>> = {};
  numbered.forEach((list, block) => {
    for (const s of list) {
      const many = (keys.get(s.category)?.length ?? 0) > 1 && s.category !== 'PACIENTE';
      const text = `[${TAG[s.category]}${many ? ` ${s.n + 1}` : ''}]`;
      replacements.push({ block, start: s.start, end: s.end, text, category: s.category });
      counts[s.category] = (counts[s.category] ?? 0) + 1;
    }
  });

  // Valores sensibles para el control de fugas: los de etiqueta y los de formato fuerte.
  const entities: Entity[] = [...found];
  resolved.forEach((list, i) => {
    for (const s of list) {
      if (s.priority >= PRIORITY.context && s.priority < PRIORITY.token && !PERSON_CATS.has(s.category)) {
        entities.push({ category: s.category, value: blocks[i]!.text.slice(s.start, s.end), propagate: 'id' });
      }
    }
  });

  return { replacements, counts, entities: dedupeEntities(entities), labelColumns, warnings };
}

/** «Dolores Campos» sí, «dolores, campos» no. */
export function everyWordCapitalized(s: string): boolean {
  return s
    .split(/[\s\u00a0,]+/)
    .filter(w => w && !PARTICLES.has(fold(w)))
    .every(w => isUpperLetter(w[0]));
}

function wordsOf(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9'ª-]+/)
    .map(w => w.replace(/^-+|-+$/g, ''))
    .filter(w => w.length >= 2 && !PARTICLES.has(w));
}

function personIndex(found: Entity[]): Array<[Category, Set<string>]> {
  const out: Array<[Category, Set<string>]> = [];
  for (const f of found) {
    if (f.propagate !== 'name') continue;
    out.push([f.category, new Set(nameWords(f.value))]);
  }
  // El paciente primero: si coincide con paciente y médico, gana paciente.
  return out.sort((a, b) => (a[0] === 'PACIENTE' ? -1 : 0) - (b[0] === 'PACIENTE' ? -1 : 0));
}

/**
 * Extiende un tramo de persona a las palabras contiguas que son parte del mismo
 * nombre, aunque sean ambiguas: «[GARCÍA], DOLORES» → «[GARCÍA, DOLORES]».
 */
function extendPersons(text: string, list: Span[], persons: Array<[Category, Set<string>]>): void {
  const RIGHT = /^([\s\u00a0,]+(?:(?:de|del|la|las|los|y|DE|DEL|LA|LAS|LOS|Y)[\s\u00a0]+)*)([\p{L}'’.ª-]+)/u;
  const LEFT = /([\p{L}'’.ª-]+)((?:[\s\u00a0]+(?:de|del|la|las|los|y|DE|DEL|LA|LAS|LOS|Y))*[\s\u00a0,]+)$/u;
  for (const s of list) {
    if (!PERSON_CATS.has(s.category)) continue;
    const own = wordsOf(text.slice(s.start, s.end));
    const set = persons.find(([, ws]) => own.some(w => ws.has(w)))?.[1];
    if (!set) continue;
    const blocked = (a: number, b: number) => list.some(o => o !== s && a < o.end && o.start < b);
    for (let guard = 0; guard < 6; guard++) {
      const m = RIGHT.exec(text.slice(s.end));
      if (!m) break;
      const w = fold(m[2]!).replace(/[.]+$/, '');
      if (!set.has(w) || !isUpperLetter(m[2]![0])) break;
      const end = s.end + m[0].length;
      if (blocked(s.end, end)) break;
      s.end = end;
    }
    for (let guard = 0; guard < 6; guard++) {
      const m = LEFT.exec(text.slice(0, s.start));
      if (!m) break;
      const w = fold(m[1]!).replace(/[.]+$/, '');
      if (!set.has(w) || !isUpperLetter(m[1]![0])) break;
      const start = s.start - m[0].length;
      if (blocked(start, s.start)) break;
      s.start = start;
    }
  }
}

const BOUND_L = '(?<![a-z0-9])';
const BOUND_R = '(?![a-z0-9])';

function flexible(foldedValue: string): string {
  return foldedValue
    .split(/\s+/)
    .filter(Boolean)
    .map(escapeRegExp)
    .join(String.raw`[\s\u00a0,]+`);
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Partes de una dirección que no identifican a nadie («BAJO», «2º B», «PUERTA 3»). */
const FLOOR_WORDS = new Set([
  'bajo', 'baja', 'atico', 'entresuelo', 'principal', 'izquierda', 'derecha', 'izda', 'dcha', 'izq', 'puerta',
  'pta', 'piso', 'planta', 'escalera', 'esc', 'portal', 'bloque', 'blq', 'local', 'centro', 'interior', 'exterior',
  'sn', 'km', 'n', 'no', 'num', 'numero',
]);

/** Fecha → [día, mes, año] a partir de «03/04/1952», «1952-04-03» o «3 de abril de 1952». */
function parseDate(v: string): [number, number, string] | null {
  let m = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2,4})/.exec(v);
  if (m) return [Number(m[1]), Number(m[2]), m[3]!];
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return [Number(m[3]), Number(m[2]), m[1]!];
  m = new RegExp(String.raw`^(\d{1,2})\s+(?:de\s+)?(${MONTHS.join('|')}|setiembre)\s+(?:de\s+|del\s+)?(\d{2,4})`).exec(fold(v));
  if (m) return [Number(m[1]), m[2] === 'setiembre' ? 9 : MONTHS.indexOf(m[2]!) + 1, m[3]!];
  return null;
}

export function buildPatterns(found: Entity[]): Pattern[] {
  const out: Pattern[] = [];
  const push = (category: Category, src: string, priority: number, caseCheck: boolean, rule: string, single = false) =>
    out.push({ category, priority, caseCheck, single, rule, re: new RegExp(`${BOUND_L}(?:${src})${BOUND_R}`, 'g') });

  for (const f of found) {
    const v = squash(f.value);
    const fv = fold(v);
    switch (f.propagate) {
      case 'name': {
        const { phrases, strictPhrases, tokens, initials } = namePatterns(v);
        for (const src of phrases) push(f.category, src, PRIORITY.phrase, false, 'nombre');
        for (const src of strictPhrases) {
          push(f.category, src, PRIORITY.phrase, false, 'nombre-ambiguo');
          out[out.length - 1]!.everyWord = true;
        }
        for (const src of initials) push(f.category, src, PRIORITY.phrase, false, 'iniciales');
        for (const src of tokens) push(f.category, src, PRIORITY.token, true, 'nombre-suelto', true);
        break;
      }
      case 'date': {
        const d = parseDate(v);
        if (d) {
          const [day, mon, y] = d;
          const yy = y.length === 4 ? `(?:${y}|${y.slice(2)})` : y;
          push(f.category, String.raw`0?${day}\s*[/.-]\s*0?${mon}\s*[/.-]\s*${yy}`, PRIORITY.exact, false, 'fecha');
          const month = MONTHS[mon - 1];
          if (month) push(f.category, String.raw`${day}\s+(?:de\s+)?${month}\s+(?:de\s+|del\s+)?${yy}`, PRIORITY.exact, false, 'fecha');
          if (y.length === 4) push(f.category, String.raw`${y}-0?${mon}-0?${day}`, PRIORITY.exact, false, 'fecha');
        } else if (fv.length >= 4) push(f.category, flexible(fv), PRIORITY.exact, false, 'exacto');
        break;
      }
      case 'id': {
        const compact = fv.replace(/[\s.\-/]/g, '');
        if (compact.length >= 4) {
          push(f.category, compact.split('').map(escapeRegExp).join(String.raw`[\s.\-/]?`), PRIORITY.exact, false, 'identificador');
        }
        const digits = compact.replace(/\D/g, '');
        if (digits.length >= 7 && digits !== compact) push(f.category, digits, PRIORITY.exact, false, 'identificador');
        break;
      }
      case 'address': {
        if (fv.length >= 4) push(f.category, flexible(fv), PRIORITY.exact, false, 'direccion');
        for (const cp of v.match(/(?<!\d)\d{5}(?!\d)/g) ?? []) push('CP', cp, PRIORITY.exact, false, 'direccion');
        for (const part of v.split(/[.,;\n()]|\s[-–]\s/)) {
          // Sin códigos postales ni números de portal.
          const p = squash(part.replace(/\b\d+[ºª°]?[a-z]?\b/gi, ' ').replace(/\b(?:n[º°o]|s\/n|km)\b\.?/gi, ' ').replace(/[-–]/g, ' '));
          if (!p) continue;
          const sig = p.split(' ').filter(w => !PARTICLES.has(fold(w)) && !FLOOR_WORDS.has(fold(w).replace(/\./g, '')));
          if (sig.length >= 2) {
            const isStreet = /^(c\/|calle|avda|avenida|av\.|plaza|pza|paseo|urb|camino|carretera|ctra|barriada|ronda|travesia|glorieta|pasaje|edificio|residencial)/.test(fold(p));
            push(isStreet ? 'DIRECCION' : 'LOCALIDAD', flexible(fold(p)), PRIORITY.exact, false, 'direccion');
          } else if (sig.length === 1) {
            const w = fold(sig[0]!).replace(/\./g, '');
            if (w.length >= 4 && !AMBIGUOUS.has(w)) push('LOCALIDAD', escapeRegExp(w), PRIORITY.token, true, 'localidad', true);
          }
        }
        break;
      }
      case 'exact': {
        if (fv.length < 3) break;
        if (!/\s/.test(fv)) push(f.category, escapeRegExp(fv), PRIORITY.exact, true, 'exacto', !/[\d@]/.test(fv));
        else push(f.category, flexible(fv), PRIORITY.exact, false, 'exacto');
        break;
      }
      case 'none':
        break;
    }
  }
  return out;
}

const GROUP: Partial<Record<Category, string>> = {
  PACIENTE: 'persona', MEDICO: 'persona', PERSONA: 'persona',
  DIRECCION: 'lugar', LOCALIDAD: 'lugar', CP: 'lugar', CENTRO: 'lugar',
  NHC: 'id', DNI: 'id', NSS: 'id', TARJETA_SANITARIA: 'id', COLEGIADO: 'id', TELEFONO: 'id', IDENTIFICADOR: 'id',
  IBAN: 'id', TARJETA_BANCARIA: 'id',
};

function resolveOverlaps(list: Span[]): Span[] {
  const sorted = [...list].sort(
    (a, b) => b.priority - a.priority || b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const accepted: Span[] = [];
  for (const s of sorted) {
    const over = accepted.filter(a => s.start < a.end && a.start < s.end);
    if (over.length === 0) {
      accepted.push({ ...s });
      continue;
    }
    // Mismo grupo (dos detecciones de la misma dirección, del mismo identificador…): se unen,
    // para no dejar visible la parte que solo cubría la de menor prioridad.
    const g = GROUP[s.category];
    if (g && over.every(a => GROUP[a.category] === g)) {
      const keep = over[0]!;
      keep.start = Math.min(s.start, ...over.map(a => a.start));
      keep.end = Math.max(s.end, ...over.map(a => a.end));
      for (const a of over.slice(1)) accepted.splice(accepted.indexOf(a), 1);
    }
  }
  return accepted.sort((a, b) => a.start - b.start);
}

const MERGEABLE = new Set<Category>(['PACIENTE', 'MEDICO', 'PERSONA', 'DIRECCION', 'LOCALIDAD', 'CENTRO']);

const HOUSE_NUMBER =
  /^[\s\u00a0,]*(?:(?:n[º°o]\.?|N[º°O]\.?|núm\.?|NÚM\.?|num\.?|km\.?|Km\.?|KM\.?)[\s\u00a0]*)?\d+(?:[.,]\d+)?[A-Za-z]?(?:[\s\u00a0]*,?[\s\u00a0]*\d+[º°ª]?[\s\u00a0]*-?[\s\u00a0]*[A-Za-z]?)?(?![\p{L}\p{N}])/u;

function mergeAdjacent(text: string, list: Span[]): Span[] {
  // Una dirección encontrada por propagación se extiende al número de portal que la sigue.
  for (let k = 0; k < list.length; k++) {
    const s = list[k]!;
    if (s.category !== 'DIRECCION') continue;
    const m = HOUSE_NUMBER.exec(text.slice(s.end));
    if (!m) continue;
    const newEnd = s.end + m[0].length;
    const next = list[k + 1];
    if (!next || next.start >= newEnd) s.end = newEnd;
  }
  const out: Span[] = [];
  for (const s of list) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.category === s.category &&
      MERGEABLE.has(s.category) &&
      /^[\s\u00a0,]*(?:(?:de|del|la|las|los|y)[\s\u00a0]+)*$/i.test(text.slice(prev.end, s.start))
    ) {
      prev.end = Math.max(prev.end, s.end);
      prev.priority = Math.max(prev.priority, s.priority);
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

function dedupeEntities(list: Entity[]): Entity[] {
  const seen = new Set<string>();
  return list.filter(e => {
    const k = `${e.category}|${e.propagate}|${fold(squash(e.value))}`;
    if (seen.has(k) || squash(e.value) === '') return false;
    seen.add(k);
    return true;
  });
}

/** Aplica las sustituciones a los textos de los bloques (para el texto plano y las pruebas). */
export function applyToTexts(blocks: Block[], replacements: Replacement[]): string[] {
  const texts = blocks.map(b => b.text);
  const byBlock = new Map<number, Replacement[]>();
  for (const r of replacements) {
    if (!byBlock.has(r.block)) byBlock.set(r.block, []);
    byBlock.get(r.block)!.push(r);
  }
  for (const [i, list] of byBlock) {
    let t = texts[i]!;
    for (const r of [...list].sort((a, b) => b.start - a.start)) t = t.slice(0, r.start) + r.text + t.slice(r.end);
    texts[i] = t;
  }
  return texts;
}
