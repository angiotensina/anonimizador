import type { Block, CellRef } from './types';

/**
 * Texto plano del informe ya anonimizado. Las tablas «etiqueta | valor» se
 * escriben como «Etiqueta: valor» en una línea; el resto de tablas, con las
 * celdas separadas por tabuladores.
 */
export function toPlainText(blocks: Block[], texts: string[], labelColumns: CellRef[]): string {
  const clean = (s: string) => s.replace(/[\t\u00a0 ]+/g, ' ').trim();
  const isLabelCol = (t: number, r: number, c: number) =>
    labelColumns.some(l => l.table === t && l.row === r && l.col === c);

  const lines: string[] = [];
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i]!;
    if (!b.cell) {
      lines.push(clean(texts[i]!));
      i++;
      continue;
    }
    // Reunir la fila completa de la tabla.
    const { table, row } = b.cell;
    const rowCells = new Map<number, string[]>();
    while (i < blocks.length && blocks[i]!.cell?.table === table && blocks[i]!.cell?.row === row) {
      const c = blocks[i]!.cell!.col;
      if (!rowCells.has(c)) rowCells.set(c, []);
      rowCells.get(c)!.push(clean(texts[i]!));
      i++;
    }
    const cols = [...rowCells.keys()].sort((a, b) => a - b);
    const used = new Set<number>();
    const parts: string[] = [];
    for (const c of cols) {
      if (used.has(c)) continue;
      if (isLabelCol(table, row, c) && rowCells.has(c + 1)) {
        const split = (xs: string[]) => xs.flatMap(x => x.split('\n')).map(x => x.replace(/[\t\u00a0 ]+/g, ' ').trim());
        const labels = split(rowCells.get(c)!);
        let values = split(rowCells.get(c + 1)!);
        if (values.every(v => /^:?$/.test(v)) && rowCells.has(c + 2)) {
          values = split(rowCells.get(c + 2)!);
          used.add(c + 2);
        }
        const pairLines: string[] = [];
        // Con líneas en blanco que no cuadran, se emparejan solo las no vacías.
        const ne = (xs: string[]) => xs.filter(Boolean);
        const [L, V] = labels.length === values.length ? [labels, values] : [ne(labels), ne(values)];
        for (let k = 0; k < Math.max(L.length, V.length); k++) {
          const l = L[k] ?? '';
          const v = (V[k] ?? '').replace(/^:\s*/, '');
          if (!l && !v) continue;
          const label = l && !/[:]$/.test(l) ? `${l}:` : l;
          pairLines.push(label && v ? `${label} ${v}` : label || v);
        }
        if (parts.length) {
          lines.push(parts.join('\t'));
          parts.length = 0;
        }
        lines.push(...pairLines);
        used.add(c);
        used.add(c + 1);
      } else {
        parts.push(rowCells.get(c)!.filter(Boolean).join(' '));
        used.add(c);
      }
    }
    if (parts.some(Boolean)) lines.push(parts.join('\t').replace(/\t+$/, ''));
  }
  // Como mucho una línea en blanco seguida.
  const out: string[] = [];
  for (const l of lines) {
    if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
