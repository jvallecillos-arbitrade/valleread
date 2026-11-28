# ValleRead

Lector y editor de documentos Markdown y de texto para Windows, inspirado en Zettlr. Pensado para escribir un libro (un capítulo por archivo, más notas) y para trabajar con documentos de proyectos con IA. Interfaz en español.

## Tecnología

Electron + CodeMirror 6. La interfaz se empaqueta con esbuild en `dist/`.

```
npm install
npm start          # empaqueta la interfaz y abre la app en modo desarrollo
npm run dist       # genera release\ValleRead Setup x.y.z.exe (instalador por usuario, sin administrador)
```

Con `VALLEREAD_DEV=1`, Ctrl+Mayús+I abre las herramientas de desarrollo.

## Instalar en el equipo

Ejecutar `release\ValleRead Setup x.y.z.exe` (con `/S` no pregunta nada). Se instala en `%LOCALAPPDATA%\Programs\valleread`, crea accesos directos y se registra para abrir `.md` y `.txt`. La app debe estar cerrada al actualizar.

## Probar sin intervención

```
set VALLEREAD_TEST=<carpeta de salida>
set VALLEREAD_TEST_OPEN=<carpeta con documentos .md>
node_modules\electron\dist\electron.exe .
```

Abre la carpeta, toma capturas (edición, vista híbrida, lectura, lectura seguida, tema oscuro, búsqueda, cambio externo, abrir rápido) y escribe `resultado.json` con las comprobaciones de recarga externa, guardado automático y copias. Usa su propia carpeta de datos dentro de la de salida. **Modifica el primer documento de la carpeta** (le añade líneas), así que úsalo con una copia. Ver `runTest` en `src/main/main.js`.

## Estructura

- `src/main/main.js`: proceso principal. Lee el árbol de carpetas (solo archivos de texto; omite `node_modules`, `.git`, `bin`, `dist`…), lee y escribe con copia diaria en `%APPDATA%\ValleRead\versiones` (60 por documento), vigila cambios externos con chokidar (ignora sus propias escrituras), busca y reemplaza en carpetas, menú contextual con el corrector ortográfico.
- `src/main/preload.js`: API expuesta a la interfaz (`window.api`).
- `src/renderer/app.js`: interfaz: índice de carpetas, pestañas, guardado automático (800 ms), cambios externos (recarga si no hay cambios sin guardar; si los hay, aviso para elegir), modo Leer, «Leer seguido» de una carpeta, esquema, recuentos y objetivo diario, búsqueda en carpeta, abrir rápido (Ctrl+P), versiones, ajustes.
- `src/renderer/editor.js`: CodeMirror con edición híbrida (oculta las marcas Markdown fuera de la línea del cursor, imágenes, casillas, viñetas, enlaces `[[ ]]` con autocompletado).
- `src/renderer/markdown.js`: render de lectura con markdown-it y recuento de palabras.
- `src/renderer/styles.css`: temas claro y oscuro (acento azul compartido con ValleView), letra Literata para leer.
- `tools/MakeIcon.cs`: genera `assets/icon.ico` con el csc de .NET Framework.

## Decisiones

- Los capítulos se ordenan por el nombre del archivo (orden natural: `2` antes que `10`). Al crear un documento se propone el siguiente número.
- «Leer seguido» une los `.md` de la propia carpeta; si no tiene, los de sus subcarpetas (así una carpeta `Notas` no entra en el libro).
- Exportar a Word, PDF o EPUB queda para más adelante (necesitará Pandoc).
- El antivirus del equipo de trabajo borró scripts `.ps1` en otros proyectos: no crear `.ps1` en el proyecto.
