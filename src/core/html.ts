import { anonymize, applyToTexts } from './engine';
import { findLeaks } from './leaks';
import { toPlainText } from './plaintext';
import { DEFAULT_OPTIONS, type Block, type Category, type CellRef, type Options, type Replacement } from './types';

/**
 * Adaptador HTML: toma el HTML que devuelve Word (body.getHtml()), lo limpia,
 * lo anonimiza conservando el formato y genera también el texto plano.
 * Funciona con cualquier implementación de DOM (la de Word o happy-dom en las pruebas).
 */

const LEAF_BLOCKS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TD', 'TH', 'DIV', 'PRE', 'BLOCKQUOTE', 'DT', 'DD',
  'CAPTION', 'ADDRESS', 'BODY',
]);

const REMOVE = new Set([
  'SCRIPT', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'PICTURE', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS',
  'LINK', 'META', 'TITLE', 'XML', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'TEMPLATE',
]);

const KEEP_ATTRS = new Set([
  'class', 'style', 'colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'border', 'cellpadding',
  'cellspacing', 'lang', 'dir', 'span', 'start', 'type',
]);

interface Segment {
  node: Text;
  /** Desplazamiento del nodo dentro del texto del bloque. */
  offset: number;
  /** Caracteres virtuales («\n» de un <br>) justo antes de este nodo. */
  gap: number;
}

export interface DomBlocks {
  blocks: Block[];
  segments: Segment[][];
  /** Elementos <table> por índice, y sus filas (sin las de tablas anidadas). */
  tables: Element[];
  rows: Map<Element, Element[]>;
}

export interface ProcessStats {
  blocks: number;
  tables: number;
  labelColumns: number;
  replacements: number;
  inputLength: number;
  outputLength: number;
}

export interface ProcessResult {
  html: string;
  text: string;
  counts: Partial<Record<Category, number>>;
  warnings: string[];
  leaks: Category[];
  stats: ProcessStats;
}

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;

/** Quita todo lo que no es contenido visible: imágenes, metadatos, comentarios, enlaces, atributos. */
export function sanitize(doc: Document): void {
  const all = Array.from(doc.querySelectorAll('*'));
  for (const el of all) {
    if (!el.isConnected) continue;
    const tag = el.tagName.toUpperCase();
    // Formas VML (v:shape, cuadros de texto, imágenes) y propiedades de Office (o:…): fuera.
    // o:p es solo un relleno de párrafo vacío y se conserva su contenido.
    if (REMOVE.has(tag) || /^V:/.test(tag) || (/^O:/.test(tag) && tag !== 'O:P')) {
      el.remove();
      continue;
    }
    if (tag.includes(':') || tag === 'A' || tag === 'FONT') {
      // Elementos con espacio de nombres (w:sdt…), enlaces y <font>: se conserva el contenido.
      el.replaceWith(...Array.from(el.childNodes));
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (!KEEP_ATTRS.has(name) || /url\s*\(|expression\s*\(|javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      } else if (name === 'style') {
        el.setAttribute('style', cleanStyle(attr.value));
      }
    }
  }
  removeComments(doc.documentElement);
  for (const st of Array.from(doc.querySelectorAll('style'))) {
    st.textContent = (st.textContent ?? '').replace(/url\s*\([^)]*\)/gi, 'none').replace(/@import[^;]*;/gi, '');
  }
}

/**
 * Propiedades de estilo de Word que pueden llevar datos: autor de un comentario
 * (mso-comment-author), códigos de campo, marcadores… Solo se conservan las de formato.
 */
const STYLE_KEEP = /^(?!mso-)|^mso-(tab-count|spacerun|list|.*font.*|.*language|line-height-rule|pagination|yfti.*|border.*|padding.*|cell.*|table.*|style-.*|para-margin.*|outline-level|width-source|height-rule|ignore|element-wrap|layout.*|margin.*|highlight|shading|pattern|text-raise|char-.*|hyphenate|vertical-align-alt|row-margin.*|add-space|level.*|special-character|bidi.*|ansi.*|fareast.*|hansi.*|ascii.*|no-proof|kinsoku.*|outline.*|position.*|wrap.*)$/;

function cleanStyle(style: string): string {
  return style
    .split(';')
    .filter(decl => {
      const prop = decl.split(':')[0]!.trim().toLowerCase();
      return prop !== '' && STYLE_KEEP.test(prop);
    })
    .join(';');
}

function removeComments(node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === COMMENT) child.parentNode?.removeChild(child);
    else if (child.nodeType === ELEMENT) removeComments(child);
  }
}

/** Los saltos de línea del código HTML de Word no son saltos reales: pasan a ser espacios. */
function normalizeWhitespace(root: Node): void {
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === TEXT) {
        const t = c as Text;
        // Guiones de separación silábica y caracteres invisibles partirían un nombre o un DNI.
        let d = t.data.replace(/[\u00ad\u200b\u200c\u200d\u2060\ufeff]/g, '').replace(/\u2011/g, '-').replace(/[\u2007\u202f]/g, ' ');
        if (!isInside(t, 'PRE')) d = d.replace(/\r\n?|\n/g, ' ');
        if (d !== t.data) t.data = d;
      } else if (c.nodeType === ELEMENT) {
        const tag = (c as Element).tagName.toUpperCase();
        if (tag !== 'STYLE' && tag !== 'SCRIPT') walk(c);
      }
    }
  };
  walk(root);
}

function isInside(node: Node, tag: string): boolean {
  for (let p = node.parentElement; p; p = p.parentElement) if (p.tagName.toUpperCase() === tag) return true;
  return false;
}

function leafBlockOf(node: Node, body: Element): Element {
  for (let p = node.parentElement; p; p = p.parentElement) {
    if (LEAF_BLOCKS.has(p.tagName.toUpperCase())) return p;
    if (p === body) return body;
  }
  return body;
}

const leafCache = new WeakMap<Element, boolean>();

function hasLeafDescendant(el: Element): boolean {
  const cached = leafCache.get(el);
  if (cached !== undefined) return cached;
  let found = false;
  for (const d of Array.from(el.querySelectorAll('*'))) {
    if (LEAF_BLOCKS.has(d.tagName.toUpperCase())) {
      found = true;
      break;
    }
  }
  leafCache.set(el, found);
  return found;
}

const STRUCTURAL = new Set(['TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'UL', 'OL', 'DL', 'COLGROUP']);

/** Un texto solo de espacios es estructural si está entre filas/celdas o en un contenedor de párrafos. */
function isStructural(parent: Element | null, block: Element): boolean {
  if (!parent) return true;
  if (STRUCTURAL.has(parent.tagName.toUpperCase())) return true;
  return parent === block && hasLeafDescendant(block);
}

function closestTag(el: Element | null, tags: string[]): Element | null {
  for (let p = el; p; p = p.parentElement) if (tags.includes(p.tagName.toUpperCase())) return p;
  return null;
}

export function extractBlocks(doc: Document): DomBlocks {
  const body = doc.body;
  const blocks: Block[] = [];
  const segments: Segment[][] = [];
  const tableIndex = new Map<Element, number>();
  const rowCache = new Map<Element, Element[]>();
  const cellLines = new Map<Element, number>();
  let current: Element | null = null;
  let pendingBreak = false;

  const startBlock = (el: Element) => {
    let cell: Block['cell'];
    const td = closestTag(el, ['TD', 'TH']);
    const tr = td ? closestTag(td, ['TR']) : null;
    const table = tr ? closestTag(tr, ['TABLE']) : null;
    if (td && tr && table) {
      if (!tableIndex.has(table)) tableIndex.set(table, tableIndex.size);
      if (!rowCache.has(table)) {
        rowCache.set(table, Array.from(table.querySelectorAll('tr')).filter(r => closestTag(r.parentElement, ['TABLE']) === table));
      }
      const row = rowCache.get(table)!.indexOf(tr);
      const col = Array.from(tr.children).filter(c => ['TD', 'TH'].includes(c.tagName.toUpperCase())).indexOf(td);
      const line = cellLines.get(td) ?? 0;
      cellLines.set(td, line + 1);
      cell = { table: tableIndex.get(table)!, row, col, line };
    }
    blocks.push(cell ? { text: '', cell } : { text: '' });
    segments.push([]);
    current = el;
    pendingBreak = false;
  };

  const visit = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === ELEMENT) {
        const tag = (c as Element).tagName.toUpperCase();
        if (tag === 'STYLE' || tag === 'SCRIPT') continue;
        if (tag === 'BR') {
          // Salto de línea manual (Mayús+Intro): sigue siendo el mismo párrafo/celda,
          // pero en el texto del bloque cuenta como «\n».
          pendingBreak = true;
          continue;
        }
        const before = blocks.length;
        visit(c);
        if (LEAF_BLOCKS.has(tag)) {
          // Párrafo vacío: cuenta como línea (importa para alinear etiquetas y valores).
          if (blocks.length === before && !hasLeafDescendant(c as Element)) startBlock(c as Element);
          // Al salir de un bloque, lo siguiente empieza un bloque nuevo aunque sea el mismo padre.
          current = null;
        }
      } else if (c.nodeType === TEXT) {
        const t = c as Text;
        const el = leafBlockOf(t, body);
        // Sangrado del código HTML entre celdas o párrafos: no es contenido.
        if (/^[\s]*$/.test(t.data.replace(/\u00a0/g, 'x')) && isStructural(t.parentElement, el)) continue;
        let gap = 0;
        if (current !== el) startBlock(el);
        else if (pendingBreak) {
          blocks[blocks.length - 1]!.text += '\n';
          gap = 1;
        }
        pendingBreak = false;
        const b = blocks[blocks.length - 1]!;
        segments[segments.length - 1]!.push({ node: t, offset: b.text.length, gap });
        b.text += t.data;
      }
    }
  };
  visit(body);
  const tables: Element[] = [];
  for (const [el, idx] of tableIndex) tables[idx] = el;
  return { blocks, segments, tables, rows: rowCache };
}

function noHeight(el: Element): Element {
  el.removeAttribute('height');
  const style = el.getAttribute('style');
  if (style) el.setAttribute('style', style.replace(/(^|;)\s*(?:height|mso-height-rule)\s*:[^;]*/gi, '$1'));
  return el;
}

/**
 * Tabla de cabecera con todas las etiquetas en una celda y todos los valores en
 * otra: se reescribe como una fila por dato, para que al copiar y pegar cada
 * valor quede junto a su etiqueta (también en texto plano).
 */
export function pairLabelRows(doc: Document, dom: DomBlocks, labelColumns: CellRef[]): void {
  for (const ref of labelColumns) {
    const table = dom.tables[ref.table];
    const tr = table ? dom.rows.get(table)?.[ref.row] : undefined;
    if (!tr || !tr.parentNode) continue;
    const cells = Array.from(tr.children).filter(c => ['TD', 'TH'].includes(c.tagName.toUpperCase()));
    if (cells.length !== 2 || ref.col !== 0) continue;
    const [labelTd, valueTd] = cells as [Element, Element];
    const lines = (td: Element) =>
      Array.from(td.querySelectorAll('*')).filter(
        e => LEAF_BLOCKS.has(e.tagName.toUpperCase()) && !hasLeafDescendant(e),
      );
    const labels = lines(labelTd);
    const values = lines(valueTd);
    if (labels.length < 2) continue;
    const blank = (e: Element | undefined) => !e || (e.textContent ?? '').replace(/[\s\u00a0]/g, '') === '';
    const fragment: Element[] = [];
    for (let i = 0; i < Math.max(labels.length, values.length); i++) {
      if (blank(labels[i]) && blank(values[i])) continue;
      // Sin la altura de la celda original (que abarcaba todas las líneas).
      const row = noHeight(tr.cloneNode(false) as Element);
      const l = noHeight(labelTd.cloneNode(false) as Element);
      const v = noHeight(valueTd.cloneNode(false) as Element);
      if (labels[i]) l.appendChild(labels[i]!);
      if (values[i]) v.appendChild(values[i]!);
      row.append(l, v);
      fragment.push(row);
    }
    for (const row of fragment) tr.parentNode.insertBefore(row, tr);
    tr.remove();
  }
}

export function applyToDom(dom: DomBlocks, replacements: Replacement[]): void {
  const sorted = [...replacements].sort((a, b) => a.block - b.block || b.start - a.start);
  for (const r of sorted) {
    const segs = dom.segments[r.block]!;
    let first = true;
    for (const seg of segs) {
      const len = seg.node.data.length;
      const segStart = seg.offset;
      const segEnd = seg.offset + len;
      if (segEnd <= r.start || segStart >= r.end) continue;
      const from = Math.max(r.start, segStart) - segStart;
      const to = Math.min(r.end, segEnd) - segStart;
      const data = seg.node.data;
      if (first) {
        seg.node.data = data.slice(0, from) + r.text + data.slice(to);
        first = false;
      } else {
        seg.node.data = data.slice(0, from) + data.slice(to);
      }
    }
    // Recalcular desplazamientos de los segmentos de este bloque tras modificar los nodos.
    let off = 0;
    for (const seg of segs) {
      off += seg.gap;
      seg.offset = off;
      off += seg.node.data.length;
    }
    // Las sustituciones van de derecha a izquierda: los índices anteriores siguen siendo válidos.
  }
}

export function serialize(doc: Document): string {
  const styles = Array.from(doc.querySelectorAll('style'))
    .map(s => `<style>${s.textContent ?? ''}</style>`)
    .join('');
  for (const s of Array.from(doc.body.querySelectorAll('style'))) s.remove();
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${styles}</head><body>${doc.body.innerHTML}</body></html>`;
}

function attributeText(doc: Document): string {
  const parts: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('*'))) for (const a of Array.from(el.attributes)) parts.push(a.value);
  return parts.join(' ');
}

/** Todo el proceso: HTML de Word → HTML y texto anonimizados, con control de fugas. */
export function processHtml(html: string, parse: (html: string) => Document, options: Options = DEFAULT_OPTIONS): ProcessResult {
  const doc = parse(html);
  sanitize(doc);
  normalizeWhitespace(doc.body);
  const dom = extractBlocks(doc);
  const result = anonymize(dom.blocks, options);
  // Las celdas del texto plano se generan con los textos ya sustituidos.
  const texts = applyToTexts(dom.blocks, result.replacements);
  applyToDom(dom, result.replacements);
  const text = toPlainText(dom.blocks, texts, result.labelColumns);
  pairLabelRows(doc, dom, result.labelColumns);
  // Control de fugas: el texto (un bloque por línea), lo que queda en <head> y los atributos.
  const check = `${text}\n${doc.head?.textContent ?? ''}\n${attributeText(doc)}`;
  const leaks = findLeaks(check, result.entities);
  const out = serialize(doc);
  return {
    html: out,
    text,
    counts: result.counts,
    warnings: result.warnings,
    leaks,
    stats: {
      blocks: dom.blocks.length,
      tables: new Set(dom.blocks.filter(b => b.cell).map(b => b.cell!.table)).size,
      labelColumns: result.labelColumns.length,
      replacements: result.replacements.length,
      inputLength: html.length,
      outputLength: out.length,
    },
  };
}
