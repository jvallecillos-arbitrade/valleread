# ValleRead

Lector y editor de documentos Markdown y de texto para Windows, inspirado en Zettlr. Pensado para escribir un libro (un capítulo por archivo, más notas) y para trabajar con documentos de proyectos con IA. Interfaz en español.

## Tecnología

Electron + CodeMirror 6. La interfaz se empaqueta con esbuild en `dist/`.

```
npm install
npm start          # empaqueta la interfaz y abre la app en modo desarrollo
npm run dist       # genera release\ValleRead-Setup-x.y.z.exe (instalador por usuario, sin administrador)
```

Con `VALLEREAD_DEV=1`, Ctrl+Mayús+I abre las herramientas de desarrollo.

## Instalar en el equipo

Ejecutar `release\ValleRead-Setup-x.y.z.exe` (con `/S` no pregunta nada). Se instala en `%LOCALAPPDATA%\Programs\valleread`, crea accesos directos y se registra para abrir `.md` y `.txt`. La app debe estar cerrada al actualizar.

El registro en Windows lo hace `build/installer.nsh` (`customInstall` / `customUnInstall`), no `fileAssociations` de electron-builder, que solo ponía un ProgId genérico («Markdown») y no hacía salir la app en Aplicaciones predeterminadas ni en «Abrir con». Registra `ValleRead.Markdown` y `ValleRead.Texto` en `OpenWithProgids`, `Applications\ValleRead.exe`, `Software\ValleRead\Capabilities` y `RegisteredApplications`. Solo pone ValleRead como programa de los `.md` si no tenían ninguno; el predeterminado de verdad (UserChoice) lo elige el usuario. Los `.txt` no se tocan (y se limpia lo que dejaba la 1.1.0, que tapaba el Bloc de notas). Al actualizar, el desinstalador de la versión anterior se ejecuta antes que `customInstall`. `description` y `author` del `package.json` son «ValleRead» a propósito: electron-builder los pone como FileDescription y CompanyName del exe, y Windows enseña la FileDescription como nombre en «Abrir con» (y la guarda en `MuiCache`, que el instalador borra).

## Probar sin intervención

```
set VALLEREAD_TEST=<carpeta de salida>
set VALLEREAD_TEST_OPEN=<carpeta con documentos .md>
node_modules\electron\dist\electron.exe .
```

Abre la carpeta, toma capturas (edición, vista híbrida, lectura, lectura seguida, tema oscuro, búsqueda, cambio externo, abrir rápido) y escribe `resultado.json` con las comprobaciones de recarga externa, guardado automático y copias. Usa su propia carpeta de datos dentro de la de salida. **Modifica el primer documento de la carpeta** (le añade líneas), así que úsalo con una copia. Ver `runTest` en `src/main/main.js`.

## Versiones nuevas

`src/main/updater.js` pregunta a la API pública de GitHub (`releases/latest` de `jvallecillos-arbitrade/valleread`, con User-Agent `ValleRead/<versión>` y nada más) si hay una versión más nueva. La app instalada lo mira un minuto después de abrir y luego cada hora si han pasado 20 h (`updateAuto`, `updateLastCheck` en `settings.json`) y enseña la barra `#update-bar`. «Instalar» descarga el instalador a `%TEMP%\ValleRead actualización` (solo de github.com o *.githubusercontent.com; comprueba tamaño y cabecera MZ), cierra ValleRead como siempre (guardando) y al salir lanza el instalador con `--updated /S --force-run`, que instala sin preguntar y vuelve a abrirla. La primera vez que se abre una versión nueva se enseñan sus novedades (`lastVersion`, `updateFrom`).

**Cada versión publicada** sube `version` en `package.json`, lleva su entrada arriba en `src/renderer/changelog.js` y se publica en GitHub con la etiqueta `vX.Y.Z` y `release\ValleRead-Setup-X.Y.Z.exe` adjunto (las notas con líneas `- …` salen en la ventana Acerca de).

`VALLEREAD_TEST_UPDATE=<carpeta>` consulta GitHub, descarga el instalador sin instalarlo, captura la ventana Acerca de y el aviso con una versión ficticia y escribe `actualizacion.json`.

## Estructura

- `src/main/main.js`: proceso principal. Lee el árbol de carpetas (solo archivos de texto; omite `node_modules`, `.git`, `bin`, `dist`…), lee y escribe con copia diaria en `%APPDATA%\ValleRead\versiones` (60 por documento), vigila cambios externos con chokidar (ignora sus propias escrituras), busca y reemplaza en carpetas, menú contextual con el corrector ortográfico.
- `src/main/preload.js`: API expuesta a la interfaz (`window.api`).
- `src/renderer/app.js`: interfaz: índice de carpetas, pestañas, guardado automático (800 ms), cambios externos (recarga si no hay cambios sin guardar; si los hay, aviso para elegir), modo Leer, «Leer seguido» de una carpeta, esquema, recuentos y objetivo diario, búsqueda en carpeta, abrir rápido (Ctrl+P), versiones, ajustes.
- `src/renderer/editor.js`: CodeMirror con edición híbrida: oculta las marcas Markdown (imágenes, casillas, viñetas, enlaces `[[ ]]` con autocompletado). En el modo sencillo (el normal, `showMarks` falso en los ajustes) las oculta también en la línea del cursor: las marcas ocultas son `atomicRanges` (el cursor las salta), `snapPrefix` no deja el cursor delante de la marca de un título, lista o cita, Retroceso/Supr (`simpleKeys`) borran la letra de al lado de una marca oculta, no la marca, y `keepMarks` (`protectMarks` de `format.js`, un `transactionFilter` para las ediciones del usuario que no son de formato) hace que un borrado que coge solo una de las dos marcas de un formato la conserve (y saque fuera los espacios que quedarían junto a ella) o, si el formato se queda sin texto, lo borre entero. Antes pasa `smartTyping` (los dos van en `editFilter`): `==x ==`, `**x **` o `~~x ~~` no valen en Markdown, así que un espacio escrito (o que queda al borrar) al final de uno de esos formatos se pone detrás del cierre y se apunta en el campo `pendingTail`; si se sigue escribiendo justo ahí, el cierre se lleva detrás de lo nuevo. Intro dentro de un formato lo cierra y lo vuelve a abrir en la línea nueva. Con «Ver marcas» (`showMarks`) se enseñan en la línea del cursor, como antes; al cambiarlo se manda `refreshEditor`.
- `src/renderer/format.js`: órdenes de la barra de formato sobre el árbol de sintaxis: `toggleInline` (negrita, cursiva, tachado, código; sin selección, la palabra del cursor), `setBlock` (texto normal, títulos, listas), `toggleQuote`, `clearFormat`, `setLink`/`linkAtCursor`, `backspaceBlock` y `formatAt` (lo que hay en el cursor, para marcar los botones). La barra (`#format-bar`) la monta `buildFormatBar` en `app.js` y solo sale con un Markdown en modo Editar (no en modo foco); sus botones no quitan el foco al texto (`mousedown` con `preventDefault`).
- `src/renderer/markdown.js`: render de lectura con markdown-it y recuento de palabras.
- `src/renderer/highlight.js`: resaltado en colores para revisar. Amarillo es `==texto==` y el resto `<mark class="verde|azul|rojo|morado">texto</mark>` (otros programas lo enseñan al menos como resaltado). Un resaltado no pasa de una línea. `findHighlights` lo usan el editor (decoraciones que ocultan las marcas fuera de la línea del cursor) y `highlight` (Ctrl+Mayús+H con el último color, `highlightColor` en los ajustes; el menú del clic derecho › Resaltar lo pone `main.js` cuando la interfaz le dice con `editor:info` que hay un Markdown abierto). La lectura admite solo esa etiqueta `<mark>`, no HTML en general (`html: false`).
- `src/renderer/styles.css`: temas claro y oscuro (acento azul compartido con ValleView), letra Literata para leer.
- `tools/MakeIcon.cs`: genera `assets/icon.ico` con el csc de .NET Framework.

## Decisiones

- Los capítulos se ordenan por el nombre del archivo (orden natural: `2` antes que `10`). Al crear un documento se propone el siguiente número.
- «Leer seguido» une los `.md` de la propia carpeta; si no tiene, los de sus subcarpetas (así una carpeta `Notas` no entra en el libro).
- Exportar a Word, PDF o EPUB queda para más adelante (necesitará Pandoc).
- El antivirus del equipo de trabajo borró scripts `.ps1` en otros proyectos: no crear `.ps1` en el proyecto.
