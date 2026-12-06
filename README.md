# ValleRead

Lector y editor de documentos Markdown y de texto para Windows. Abres una carpeta y ves todos sus documentos en un índice; los lees cómodamente y los editas en el mismo sitio.

## Instalar en un PC nuevo

La forma rápida: descarga `ValleRead-Setup-….exe` de la última versión en **[Releases](https://github.com/jvallecillos-arbitrade/valleread/releases/latest)** y ábrelo.

Para compilarlo tú:

1. Instala [Node.js](https://nodejs.org) (versión LTS).
2. Descarga el repositorio (**Code → Download ZIP**) y descomprímelo.
3. En esa carpeta, ejecuta `npm install` y después `npm run dist`.
4. Abre `release\ValleRead-Setup-x.y.z.exe`.

## Funciones

- Índice de carpetas con recuento de palabras; varias carpetas a la vez.
- Edición híbrida: el Markdown se ve formateado y se edita directamente. Modo Leer con Ctrl+E.
- «Leer seguido»: todos los capítulos de una carpeta, uno detrás de otro, con índice.
- Guardado automático y una copia diaria de cada documento (versiones anteriores).
- Si otro programa (por ejemplo, una IA) cambia un documento, se recarga solo.
- Barra de formato al editar (títulos, negrita, cursiva, tachado, resaltado, listas, cita, enlace, quitar formato), sin ver las marcas de Markdown; «Ver marcas» las enseña en la línea que editas.
- Resaltar en colores para revisar textos: botón del marcador en la barra, clic derecho › Resaltar, o Ctrl+Mayús+H. Se guarda en el archivo (`==texto==` para el amarillo, `<mark class="verde">texto</mark>` para los demás).
- Buscar y reemplazar en toda la carpeta, enlaces `[[ ]]` entre documentos, esquema de títulos, objetivo diario de palabras, corrector ortográfico, tema claro u oscuro, modo foco.

- Avisa una vez al día si hay una versión nueva y la instala desde la propia app (se desactiva en Ajustes). Botón de ajustes › Acerca de ValleRead y novedades.

Atajos de teclado: F1 dentro de la app. Detalles técnicos en [CLAUDE.md](CLAUDE.md).
