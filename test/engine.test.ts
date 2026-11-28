import { describe, expect, it } from 'vitest';
import { dniChecksumOk } from '../src/core/detectors';
import { anonymize, applyToTexts } from '../src/core/engine';
import { fold } from '../src/core/fold';
import type { Block } from '../src/core/types';

const run = (lines: string[]) => {
  const blocks: Block[] = lines.map(text => ({ text }));
  const r = anonymize(blocks);
  return applyToTexts(blocks, r.replacements).join('\n');
};

describe('plegado', () => {
  it('conserva la longitud', () => {
    for (const s of ['ÁÉÍÓÚÑáéíóúñ', 'İstanbul', 'Nº 21', 'ﬁ', '😀 x']) expect(fold(s).length).toBe(s.length);
    expect(fold('MUÑOZ Álvarez')).toBe('munoz alvarez');
  });
});

describe('DNI', () => {
  it('valida la letra de control', () => {
    expect(dniChecksumOk('12345678Z')).toBe(true);
    expect(dniChecksumOk('12345678A')).toBe(false);
    expect(dniChecksumOk('X1234567L')).toBe(true);
  });
  it('sustituye DNI y NIE en cualquier formato', () => {
    const out = run(['DNI 12.345.678-Z, NIE X-1234567-L, otro 87654321X.']);
    expect(out).toBe('DNI [DNI], NIE [DNI], otro [DNI].');
  });
  it('no confunde unidades con un DNI', () => {
    expect(run(['Penicilina 1.000.000 U cada 8 horas'])).toBe('Penicilina 1.000.000 U cada 8 horas');
  });
});

describe('etiquetas en línea', () => {
  it('«Nombre: …» propaga el nombre al resto del texto', () => {
    const out = run(['Nombre: Juan Carlos Benítez Ojeda', 'El paciente Juan Carlos acude. Sr. Benítez estable.']);
    expect(out).toBe('Nombre: [PACIENTE]\nEl paciente [PACIENTE] acude. Sr. [PACIENTE] estable.');
  });
  it('no toma una frase clínica por un nombre', () => {
    expect(run(['Paciente: varón de 80 años con disnea.'])).toBe('Paciente: varón de 80 años con disnea.');
  });
  it('no rompe palabras clínicas que coinciden con apellidos ambiguos', () => {
    const out = run(['Nombre: Luis Hierro Campos', 'Hierro: 40 µg/dL. Campos pulmonares limpios. Luis Hierro Campos estable.']);
    expect(out).toBe('Nombre: [PACIENTE]\nHierro: 40 µg/dL. Campos pulmonares limpios. [PACIENTE] estable.');
  });
});

describe('detectores genéricos', () => {
  it('teléfonos, correos, URLs y números largos', () => {
    const out = run(['Tel.: 952 12 34 56, móvil +34 612345678, correo a.b@c.es, web www.clinica.es, ref 1234567.']);
    expect(out).toBe('Tel.: [TELÉFONO], móvil [TELÉFONO], correo [EMAIL], web [URL], ref [IDENTIFICADOR].');
  });
  it('no toca valores analíticos ni fechas clínicas', () => {
    const s = 'Leucocitos 12.860/µl, plaquetas 170.000/µl, INR 7,4 el 12/09/2026, FG 52 ml/min/1,73 m².';
    expect(run([s])).toBe(s);
  });
  it('direcciones con tipo de vía y número', () => {
    expect(run(['Vive en C/ Mayor 12, 3º B, desde 2020.'])).toBe('Vive en [DIRECCIÓN], desde 2020.');
    expect(run(['Realiza paseo de 30 minutos diarios.'])).toBe('Realiza paseo de 30 minutos diarios.');
  });
  it('centros sanitarios, pero no servicios genéricos', () => {
    expect(run(['Seguido en el Hospital Universitario Virgen del Mar y en Hospital de Día.'])).toBe(
      'Seguido en el [CENTRO SANITARIO] y en Hospital de Día.',
    );
  });
});

describe('tabla de etiquetas desalineada', () => {
  it('oculta todos los valores si no cuadran', () => {
    const blocks: Block[] = [
      { text: 'Nombre:', cell: { table: 0, row: 0, col: 0, line: 0 } },
      { text: 'Sexo:', cell: { table: 0, row: 0, col: 0, line: 1 } },
      { text: 'DNI:', cell: { table: 0, row: 0, col: 0, line: 2 } },
      { text: '12345678Z', cell: { table: 0, row: 0, col: 1, line: 0 } },
      { text: 'LÓPEZ, ANA', cell: { table: 0, row: 0, col: 1, line: 1 } },
      { text: 'MUJER', cell: { table: 0, row: 0, col: 1, line: 2 } },
    ];
    const r = anonymize(blocks);
    const out = applyToTexts(blocks, r.replacements);
    expect(out.slice(3)).toEqual(['[DATO PERSONAL]', '[DATO PERSONAL]', '[DATO PERSONAL]']);
    expect(r.warnings.length).toBe(1);
  });
});
