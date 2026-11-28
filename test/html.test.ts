import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { processHtml } from '../src/core/html';

const parse = (html: string) => {
  const window = new Window();
  return new window.DOMParser().parseFromString(html, 'text/html') as unknown as Document;
};

const fixture = readFileSync(new URL('./fixtures/informe-ficticio.html', import.meta.url), 'utf8');

describe('informe ficticio con la plantilla de la clínica', () => {
  const r = processHtml(fixture, parse);
  const both = `${r.text}\n${r.html}`;

  it('no deja ningún dato identificativo', () => {
    const forbidden = [
      'B01234', 'GARCÍA LÓPEZ', 'GARCÍA', 'García', 'MARÍA DOLORES', 'María Dolores', '03/04/1952',
      'NARANJOS', 'Naranjos', 'VILLAFRANCA', 'Villafranca', '12345678Z', 'PÉREZ RUIZ', 'ANTONIO',
      '612 34 56 78', 'maria.garcia@example.com', 'Fernández Gil', 'AN0123456789', '28 12345678 40',
      '952 000 111', '290012345', 'San Rafael', 'Santa Elena', 'historia.example.com', 'logo.png',
    ];
    for (const f of forbidden) expect(both, f).not.toContain(f);
    expect(r.leaks).toEqual([]);
  });

  it('conserva el contenido clínico', () => {
    for (const keep of [
      'FEMENINO', 'PRIVADO', '27/11/2026', 'Hierro: 52', 'Dolores abdominales', 'Murphy', 'Simpson',
      'Hospital de Día', 'Mujer de 74 años', 'Paciente: mujer de 74 años', '14.700', '264.000', '19.666,2',
      'INFORME CLINICO',
    ]) {
      expect(r.text, keep).toContain(keep);
    }
  });

  it('usa etiquetas coherentes', () => {
    expect(r.text).toContain('Nº de Historia: [Nº HISTORIA]');
    expect(r.text).toContain('Nombre: [PACIENTE]');
    expect(r.text).toContain('Fecha de nacimiento: [FECHA DE NACIMIENTO]');
    expect(r.text).toContain('Sexo: FEMENINO');
    expect(r.text).toContain('Dirección: [DIRECCIÓN]');
    expect(r.text).toContain('DNI: [DNI]');
    expect(r.text).toContain('La Sra. [PACIENTE] refiere');
    expect(r.text).toContain('[PACIENTE] vive sola');
    expect(r.text).toContain('Realizado por Dr.: [MÉDICO 1]');
    expect(r.text).toContain('Dra. [MÉDICO 2]');
    expect(r.text).toContain('FDO: [MÉDICO 1]');
    expect(r.text).toContain('[TELÉFONO]');
    expect(r.text).toContain('[EMAIL]');
    expect(r.text).toContain('[CENTRO SANITARIO]');
  });

  it('reescribe la cabecera con una fila por dato', () => {
    const rows = parse(r.html).querySelector('table')!.querySelectorAll('tr');
    const pairs = Array.from(rows).map(tr => Array.from(tr.querySelectorAll('td')).map(td => (td.textContent ?? '').replace(/\s+/g, ' ').trim()));
    expect(pairs[0]).toEqual(['Nº de Historia:', '[Nº HISTORIA]']);
    expect(pairs[1]).toEqual(['Nombre:', '[PACIENTE]']);
    expect(pairs.find(p => p[0] === 'Sexo:')).toEqual(['Sexo:', 'FEMENINO']);
    expect(pairs.find(p => p[0] === 'E-mail:')).toEqual(['E-mail:', '']);
  });

  it('limpia metadatos, imágenes y enlaces del HTML', () => {
    expect(r.html).not.toMatch(/<img|<title|href=|DocumentProperties|Author/i);
    expect(r.html).toContain('<table');
    expect(r.html).toContain('<b>');
  });
});
