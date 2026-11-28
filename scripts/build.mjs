// Compila el complemento en dist/ y genera los manifiestos.
//   node scripts/build.mjs                 → dist/ + dist/manifest-dev.xml (https://localhost:3000)
//   ANON_PROD_URL=https://… node scripts/build.mjs → además dist/manifest-prod.xml
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const IDS = {
  dev: 'B4C4D5C6-8218-4D7E-804A-22A43F1C3D43',
  prod: '6291E1A4-7250-4D3C-9691-E0A715AB4840',
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets'), { recursive: true });

await build({
  entryPoints: { commands: join(root, 'src/office/commands.ts'), dialog: join(root, 'src/office/dialog.ts') },
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: ['safari15'],
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
});

for (const f of ['commands.html', 'dialog.html', 'about.html']) copyFileSync(join(root, 'src/office', f), join(dist, f));
for (const f of readdirSync(join(root, 'assets'))) if (f.endsWith('.png')) copyFileSync(join(root, 'assets', f), join(dist, 'assets', f));

// Versión del manifiesto: 4 números (Office exige x.y.z.w).
const version = `${pkg.version}.0`;
const template = readFileSync(join(root, 'manifest.template.xml'), 'utf8');
const manifest = (base, id, name) =>
  template
    .replaceAll('{{BASE}}', base.replace(/\/$/, ''))
    .replaceAll('{{ORIGIN}}', new URL(base).origin)
    .replaceAll('{{ID}}', id)
    .replaceAll('{{NAME}}', name)
    .replaceAll('{{VERSION}}', version);

writeFileSync(join(dist, 'manifest-dev.xml'), manifest('https://localhost:3000', IDS.dev, 'Anonimizador (pruebas)'));
const prod = process.env.ANON_PROD_URL;
if (prod) {
  if (!/^https:\/\//.test(prod)) throw new Error('ANON_PROD_URL debe empezar por https://');
  writeFileSync(join(dist, 'manifest-prod.xml'), manifest(prod, IDS.prod, 'Anonimizador'));
}
console.log(`dist/ listo (versión ${version})${prod ? ` · producción: ${prod}` : ''}`);
