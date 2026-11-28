import { detectGeneric, PRIORITY } from './detectors';
import { escapeRegExp, fold, isUpperLetter, squash } from './fold';
import { matchLabel, type LabelRule, type Propagation } from './labels';
import { namePatterns, parseName, PARTICLES } from './names';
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

interface Found {
  category: Category;
  value: string;
  propagate: Propagation;
}

interface Pattern {
  category: Category;
  priority: number;
  re: RegExp; // sobre el texto plegado
  caseCheck: boolean; // exigir mayúscula inicial en el original
  rule: string;
}

const PERSON_CATS = new Set<Category>(['PACIENTE', 'MEDICO', 'PERSONA']);

/**
 * Anonimiza una lista de bloques (párrafos) y devuelve las sustituciones a
 * aplicar. No modifica los bloques.
 */
export function anonymize(blocks: Block[], options: Options = DEFAULT_OPTIONS): AnonymizationResult {
  const spans: Span[][] = blocks.map(() => []);
  const found: Found[] = [];
  const warnings: string[] = [];
  const labelColumns: CellRef[] = [];
  const labelBlocks = new Set<number>();

  const effectiveCategory = (rule: LabelRule): Category | null => {
    if (rule.category === 'ASEGURADORA' && !options.aseguradora) return null;
    return rule.category;
  };

  const addValue = (blockIdx: number, start: number, end: number, rule: LabelRule, cat: Category | null) => {
    const text = blocks[blockIdx]!.text;
    // Recortar espacios y tabuladores a ambos lados del valor.
    while (start < end && /[\s ]/.test(text[start]!)) start++;
    while (end > start && /[\s ]/.test(text[end - 1]!)) end--;
    if (end <= start || cat === null) return;
    spans[blockIdx]!.push({ start, end, category: cat, priority: PRIORITY.label, rule: `etiqueta:${rule.id}` });
    found.push({ category: cat, value: text.slice(start, end), propagate: rule.propagate });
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

  for (const [rk, colSet] of rows) {
    const [table, row] = rk.split(':').map(Number) as [number, number];
    const cols = [...colSet].sort((a, b) => a - b);
    for (let ci = 0; ci < cols.length - 1; ci++) {
      const col = cols[ci]!;
      if (cols[ci + 1] !== col + 1) continue;
      const labelLines = cells.get(`${table}:${row}:${col}`) ?? [];
      const valueLines = cells.get(`${table}:${row}:${col + 1}`) ?? [];
      if (labelBlocks.has(labelLines[0] ?? -1)) continue;
      const rules = labelLines.map(b => matchLabel(blocks[b]!.text));
      const nonEmpty = labelLines.filter(b => squash(blocks[b]!.text) !== '');
      const labeled = rules.filter(Boolean).length;
      if (labeled === 0 || labeled < nonEmpty.length * 0.5) continue;

      const tryAlign = (labels: number[], values: number[], ruleOf: (i: number) => LabelRule | null) => {
        const pairs: Array<[LabelRule, number | undefined]> = [];
        for (let i = 0; i < labels.length; i++) {
          const rule = ruleOf(i);
          if (rule) pairs.push([rule, values[i]]);
        }
        const ok = pairs.every(([rule, vb]) => {
          const v = vb === undefined ? '' : squash(blocks[vb]!.text);
          return v === '' || !rule.expect || rule.expect(v);
        });
        return ok ? pairs : null;
      };

      let pairs = tryAlign(labelLines, valueLines, i => rules[i] ?? null);
      if (!pairs) {
        const ne = labelLines.filter(b => squash(blocks[b]!.text) !== '');
        const nv = valueLines.filter(b => squash(blocks[b]!.text) !== '');
        pairs = tryAlign(ne, nv, i => matchLabel(blocks[ne[i]!]!.text));
      }
      labelLines.forEach(b => labelBlocks.add(b));
      labelColumns.push({ table, row, col });
      if (pairs) {
        for (const [rule, vb] of pairs) {
          if (vb === undefined) continue;
          labelBlocks.add(vb);
          addValue(vb, 0, blocks[vb]!.text.length, rule, effectiveCategory(rule));
        }
      } else {
        warnings.push('Una tabla de datos no está alineada: se han ocultado todos sus valores.');
        for (const vb of valueLines) {
          labelBlocks.add(vb);
          const t = blocks[vb]!.text;
          if (squash(t) === '') continue;
          spans[vb]!.push({ start: 0, end: t.length, category: 'DATO_PERSONAL', priority: PRIORITY.label, rule: 'tabla-desalineada' });
          found.push({ category: 'DATO_PERSONAL', value: squash(t), propagate: 'exact' });
        }
      }
    }
  }

  // 1b. «Etiqueta: valor» o «Etiqueta<tab>valor» dentro del mismo párrafo.
  blocks.forEach((b, i) => {
    if (labelBlocks.has(i)) return;
    const m = /^([^:\t\n]{1,60}?)(?::[ \t ]*|\t+)(\S[\s\S]*)$/.exec(b.text);
    if (!m) return;
    const rule = matchLabel(m[1]!);
    if (!rule) return;
    const start = b.text.length - m[2]!.length;
    // El valor acaba donde acaba el dato: en una frase, no se lleva el resto del párrafo.
    const rest = m[2]!;
    let len = rest.length;
    if (rule.propagate === 'name') {
      const stop = rest.search(/[;(]|\.(?=\s+\p{Lu}\p{Ll})|\s+(?:y|e|con|que|de\s+\d)\s/u);
      if (stop !== -1) len = stop;
    } else if (rule.propagate !== 'address') {
      const stop = rest.search(/[;(]|,\s|\.(?:\s|$)/);
      if (stop !== -1) len = stop;
    }
    const value = rest.slice(0, len);
    if ((rule.propagate === 'name' || rule.propagate === 'id' || rule.propagate === 'date') && rule.expect && !rule.expect(squash(value))) {
      return;
    }
    addValue(i, start, start + len, rule, effectiveCategory(rule));
  });

  // 2. Patrones de propagación a partir de los valores encontrados.
  const patterns = buildPatterns(found);

  // 3 y 4. Detectores genéricos y propagación en todos los bloques.
  const folded = blocks.map(b => fold(b.text));
  blocks.forEach((b, i) => {
    spans[i]!.push(...detectGeneric(b.text, options));
    for (const p of patterns) {
      p.re.lastIndex = 0;
      for (let m = p.re.exec(folded[i]!); m; m = p.re.exec(folded[i]!)) {
        if (m[0].length === 0) {
          p.re.lastIndex++;
          continue;
        }
        if (p.caseCheck && !isUpperLetter(b.text[m.index])) continue;
        spans[i]!.push({ start: m.index, end: m.index + m[0].length, category: p.category, priority: p.priority, rule: p.rule });
      }
    }
  });

  // 5. Resolver solapamientos y unir tramos contiguos de la misma persona.
  const personTokens = personIndex(found);
  const resolved = spans.map((list, i) => mergeAdjacent(blocks[i]!.text, resolveOverlaps(list)));

  // Reetiquetar «Sr. X» si X es el paciente o un médico ya conocido.
  resolved.forEach((list, i) => {
    for (const s of list) {
      if (s.category !== 'PERSONA') continue;
      const words = wordsOf(blocks[i]!.text.slice(s.start, s.end));
      for (const [cat, toks] of personTokens) {
        if (words.some(w => toks.has(w))) {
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
  const entities: Entity[] = found.map(f => ({ category: f.category, value: f.value }));
  resolved.forEach((list, i) => {
    for (const s of list) {
      if (s.priority >= PRIORITY.context && !PERSON_CATS.has(s.category)) {
        entities.push({ category: s.category, value: blocks[i]!.text.slice(s.start, s.end) });
      }
    }
  });

  return { replacements, counts, entities: dedupeEntities(entities), labelColumns, warnings };
}

function wordsOf(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9'’-]+/)
    .filter(w => w.length >= 2 && !PARTICLES.has(w));
}

function personIndex(found: Found[]): Array<[Category, Set<string>]> {
  const out: Array<[Category, Set<string>]> = [];
  for (const f of found) {
    if (f.propagate !== 'name') continue;
    const { given, surnames } = parseName(f.value);
    const set = new Set([...given, ...surnames].map(w => fold(w)).filter(w => w.length >= 3 && !PARTICLES.has(w)));
    out.push([f.category, set]);
  }
  // El paciente primero: si coincide con paciente y médico, gana paciente.
  return out.sort((a, b) => (a[0] === 'PACIENTE' ? -1 : 0) - (b[0] === 'PACIENTE' ? -1 : 0));
}

const BOUND_L = '(?<![a-z0-9])';
const BOUND_R = '(?![a-z0-9])';

function flexible(foldedValue: string): string {
  return foldedValue
    .split(/\s+/)
    .filter(Boolean)
    .map(escapeRegExp)
    .join(String.raw`[\s ,]+`);
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function buildPatterns(found: Found[]): Pattern[] {
  const out: Pattern[] = [];
  const push = (category: Category, src: string, priority: number, caseCheck: boolean, rule: string) =>
    out.push({ category, priority, caseCheck, rule, re: new RegExp(`${BOUND_L}(?:${src})${BOUND_R}`, 'g') });

  for (const f of found) {
    const v = squash(f.value);
    const fv = fold(v);
    switch (f.propagate) {
      case 'name': {
        const { phrases, tokens } = namePatterns(v);
        for (const ph of phrases) {
          const src = ph
            .map(w => escapeRegExp(fold(w).replace(/\.$/, '')) + (w.endsWith('.') ? '\\.?' : ''))
            .join(String.raw`[\s ,]+(?:(?:de|del|la|las|los|y)[\s ]+)*`);
          push(f.category, src, PRIORITY.phrase, false, 'nombre');
        }
        for (const t of tokens) push(f.category, escapeRegExp(fold(t)), PRIORITY.token, true, 'nombre-suelto');
        break;
      }
      case 'date': {
        const m = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2,4})$/.exec(v);
        if (m) {
          const d = String(Number(m[1]));
          const mo = String(Number(m[2]));
          const y = m[3]!;
          const yy = y.length === 4 ? `(?:${y}|${y.slice(2)})` : y;
          push(f.category, String.raw`0?${d}\s*[/.-]\s*0?${mo}\s*[/.-]\s*${yy}`, PRIORITY.exact, false, 'fecha');
          const month = MONTHS[Number(mo) - 1];
          if (month && y.length === 4) push(f.category, String.raw`${d}\s+de\s+${month}\s+(?:de|del)\s+${y}`, PRIORITY.exact, false, 'fecha');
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
        for (const part of v.split(/[.,;]/)) {
          const p = squash(part);
          const sig = p.split(' ').filter(w => !PARTICLES.has(fold(w)) && !/\d/.test(w) && !/^n[º°o]$/i.test(w));
          if (sig.length >= 2) {
            const isStreet = /^(c\/|calle|avda|avenida|plaza|pza|paseo|urb|camino|carretera|ctra|barriada|ronda|travesia|glorieta|pasaje)/.test(fold(p));
            push(isStreet ? 'DIRECCION' : 'LOCALIDAD', flexible(fold(p)), PRIORITY.exact, false, 'direccion');
          } else if (sig.length === 1 && sig[0]!.length >= 4 && p.split(' ').length === 1) {
            push('LOCALIDAD', escapeRegExp(fold(sig[0]!)), PRIORITY.token, true, 'localidad');
          }
        }
        break;
      }
      case 'exact': {
        if (fv.length >= 3) push(f.category, flexible(fv), PRIORITY.exact, false, 'exacto');
        break;
      }
      case 'none':
        break;
    }
  }
  return out;
}

function resolveOverlaps(list: Span[]): Span[] {
  const sorted = [...list].sort(
    (a, b) => b.priority - a.priority || b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const accepted: Span[] = [];
  for (const s of sorted) {
    if (accepted.some(a => s.start < a.end && a.start < s.end)) continue;
    accepted.push({ ...s });
  }
  return accepted.sort((a, b) => a.start - b.start);
}

const MERGEABLE = new Set<Category>(['PACIENTE', 'MEDICO', 'PERSONA', 'DIRECCION', 'LOCALIDAD', 'CENTRO']);

const HOUSE_NUMBER =
  /^[\s ,]*(?:(?:n[º°o]\.?|N[º°O]\.?|núm\.?|NÚM\.?|num\.?)[\s ]*)?\d+[A-Za-z]?(?:[\s ]*,?[\s ]*\d+[º°ª]?[\s ]*-?[\s ]*[A-Za-z]?)?(?![\p{L}\p{N}])/u;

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
      /^[\s ,]*(?:(?:de|del|la|las|los|y)[\s ]+)*$/i.test(text.slice(prev.end, s.start))
    ) {
      prev.end = s.end;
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
    const k = `${e.category}|${fold(squash(e.value))}`;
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
