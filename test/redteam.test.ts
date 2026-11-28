/**
 * Batería de informes ficticios difíciles (test/fixtures/redteam/*.json + .html).
 * Cada .json indica qué datos NO pueden aparecer en la salida y qué texto
 * clínico SÍ debe conservarse:
 *   { "html": "caso.html", "must": ["..."], "hard": ["..."], "keep": ["..."] }
 * - must: datos con contexto suficiente (etiqueta, tratamiento, formato, nombre
 *   ya conocido). Si aparecen, la prueba falla.
 * - hard: datos sin contexto (un nombre suelto desconocido). Solo se informan.
 * - keep: texto clínico que debe seguir igual.
 * SHOW=1 npx vitest run test/redteam.test.ts  → imprime el texto anonimizado.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { fold } from '../src/core/fold';
import { processHtml } from '../src/core/html';

interface Spec {
  html: string;
  must: string[];
  hard?: string[];
  keep: string[];
}

const dir = new URL('./fixtures/redteam/', import.meta.url);
const specs = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort() : [];

const parse = (html: string) => new new Window().DOMParser().parseFromString(html, 'text/html') as unknown as Document;

const contains = (haystack: string, needle: string) =>
  needle.length >= 4 ? fold(haystack).includes(fold(needle)) : haystack.includes(needle);

describe.skipIf(specs.length === 0)('batería de informes ficticios', () => {
  for (const file of specs) {
    const spec = JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as Spec;
    const html = readFileSync(new URL(spec.html, dir), 'utf8');
    describe(file, () => {
      const r = processHtml(html, parse);
      const out = `${r.text}\n${r.html}`;
      if (process.env.SHOW) console.log(`\n===== ${file} =====\n${r.text}\n`);

      it('no deja datos identificativos (must)', () => {
        const leaked = spec.must.filter(m => contains(out, m));
        expect(leaked, `fugas: ${JSON.stringify(leaked)}`).toEqual([]);
        expect(r.leaks).toEqual([]);
      });

      it('conserva el texto clínico (keep)', () => {
        const lost = spec.keep.filter(k => !r.text.includes(k));
        expect(lost, `texto clínico perdido: ${JSON.stringify(lost)}`).toEqual([]);
      });

      it.skipIf(!spec.hard?.length)('datos difíciles (informativo)', () => {
        const leaked = (spec.hard ?? []).filter(m => contains(out, m));
        if (leaked.length) console.log(`[${file}] difíciles sin sustituir: ${JSON.stringify(leaked)}`);
        expect(true).toBe(true);
      });
    });
  }
});
