# Anonimizador de informes para Word

Complemento de Word que añade el botón **Anonimizar y copiar** en la pestaña **Inicio**. Con un clic:

1. lee el informe abierto,
2. sustituye los datos identificativos por etiquetas (`[PACIENTE]`, `[DNI]`, `[Nº HISTORIA]`…),
3. comprueba que no queda ninguno (si queda, **no copia nada** y avisa),
4. deja el informe anonimizado en el portapapeles, con formato, listo para pegar (⌘V).

El documento original no se modifica. **El informe no sale del ordenador:** todo el proceso ocurre dentro de Word. De internet solo se descarga el programa (esta web) y la biblioteca de Office de Microsoft.

## Qué se anonimiza

| Dónde | Qué |
|---|---|
| Cabecera de la plantilla | Nº de historia, nombre, fecha de nacimiento, dirección, DNI, e-mail, «Realizado por Dr.» |
| En todo el texto | El nombre del paciente y del médico en cualquier forma («Sra. García», «FDO: …»), DNI/NIE, teléfonos, correos, URLs, nº de colegiado, Seguridad Social, tarjeta sanitaria, IBAN, tarjetas bancarias, direcciones, hospitales y clínicas, números largos |
| Se conserva | Sexo, compañía, fecha del informe, fechas clínicas, edad, analíticas, fármacos, diagnósticos, epónimos (Murphy, Simpson…) |

Las reglas están en `src/core/` (`labels.ts`: etiquetas de la cabecera; `detectors.ts`: formatos; `names.ts`: nombres).

> Es un sistema de reglas: un nombre suelto y sin contexto (p. ej. un familiar citado solo por su nombre de pila) puede no detectarse. Revisa el resultado antes de compartirlo.

## Uso

1. Abre el informe en Word.
2. **Inicio › Anonimizar y copiar.**
3. Aparece un aviso breve con el resumen de lo sustituido. Pega donde quieras.

Para copiar, Word inserta un instante el texto anonimizado al final del documento, lo copia y lo borra. El documento queda igual, pero Word lo marca como modificado: al cerrarlo puedes elegir **No guardar**. Si la copia nativa no está disponible (Word antiguo), aparece una ventana con el botón **Copiar**.

## Instalación para toda la clínica (administrador de Microsoft 365)

1. Descarga el manifiesto: <https://angiotensina.github.io/anonimizador/manifest-prod.xml>
2. Entra en <https://admin.microsoft.com> › **Configuración › Aplicaciones integradas › Cargar aplicaciones personalizadas**.
3. Tipo **Complemento de Office**, sube el archivo `manifest-prod.xml`.
4. Asígnalo a **Toda la organización** (o a los usuarios que quieras) e implementa.
5. El botón aparece en Word para los usuarios asignados en unas horas (hasta 24 h). Si no aparece: cerrar Word del todo (⌘Q) y abrirlo de nuevo.

Requisitos: Word para Mac o Windows de Microsoft 365, con la cuenta de la organización iniciada en Word.

## Actualizaciones

Cada cambio que se sube a la rama `main` pasa las pruebas y se publica solo en GitHub Pages (`.github/workflows/publicar.yml`). Word usa la versión nueva al reiniciarse. Solo hay que volver a subir el manifiesto en el centro de administración si cambia el propio `manifest.template.xml` (botones, permisos, dirección): en ese caso sube antes la versión en `package.json`.

## Desarrollo

```bash
npm install
npm test            # pruebas (informe ficticio + batería de casos difíciles)
npm run typecheck
npm run icons       # regenerar iconos
npm run cert        # certificado de pruebas para https://localhost:3000
npm run dev         # compilar y servir dist/ en https://localhost:3000
```

Probar en Word para Mac con el servidor local:

1. Confiar en el certificado (solo SSL, llavero de inicio de sesión):
   `security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db certs/localhost.crt`
2. Copiar `dist/manifest-dev.xml` a `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/` **desde Finder** (⇧⌘G). macOS no deja hacerlo desde Terminal.
3. Cerrar y abrir Word, **Inicio › Complementos › Complementos de desarrollador › Anonimizador (pruebas)**.

En Word 16.113–16.115 los complementos instalados así pierden el botón al reiniciar Word y hay que volver a elegirlos (fallo de Microsoft, OfficeDev/office-js#6973). No afecta a la instalación por el administrador.

En desarrollo, el complemento escribe un registro de diagnóstico en `logs/dev.log` (solo recuentos y resultados, nunca contenido del informe).

**Nunca** uses informes reales en `test/`: todos los casos de prueba son ficticios.

## Estructura

```
src/core/      motor de anonimización (independiente de Word, con pruebas)
src/office/    botón de la cinta (commands), ventana de respaldo (dialog), portapapeles
scripts/       compilación, servidor local, certificado, iconos
test/          pruebas y casos ficticios
manifest.template.xml   plantilla del manifiesto (dev y producción)
```
