---
name: valleread-revision
description: Revisar, corregir o comentar textos en Markdown (.md) que el usuario lee y edita con ValleRead, su lector y editor. Úsala cuando diga que estáis revisando textos, que revises un capítulo, documento o borrador, que marques o resaltes partes, o cuando mencione ValleRead. Explica cómo resaltar en colores, qué significa cada color y qué formato se ve bien en ValleRead.
---

# Revisar textos para ValleRead

El usuario lee y edita sus documentos Markdown en **ValleRead** (Electron + CodeMirror, vista de edición y vista de lectura con markdown-it). Cuando revises un texto suyo, escribe las marcas directamente en el `.md` con el formato de abajo: ValleRead las enseña en color, sin las marcas, y el usuario las quita o cambia con la barra de formato (botón del marcador), el clic derecho › Resaltar o Ctrl+Mayús+H. El usuario no ve el Markdown al editar, así que cuando le expliques un cambio cítale el texto tal como se ve, sin `**`, `==` ni etiquetas.

## Resaltar en colores

| Color | Se escribe | Significado |
|---|---|---|
| Amarillo | `==texto==` | Duda: algo no queda claro o hay que decidir |
| Rojo | `<mark class="rojo">texto</mark>` | Corregir: error de ortografía, gramática, sentido o estilo |
| Verde | `<mark class="verde">texto</mark>` | Revisado y bien |
| Azul | `<mark class="azul">texto</mark>` | Nota o sugerencia (por ejemplo, una redacción alternativa) |
| Morado | `<mark class="morado">texto</mark>` | Comprobar un dato: fecha, cifra, nombre, cita, fuente |

Reglas (si no se cumplen, ValleRead no lo pinta):

- Exactamente esas formas: `class="rojo"`, `"verde"`, `"azul"` o `"morado"`, en minúsculas y con comillas dobles. No uses otros colores, `style=` ni otras etiquetas.
- El amarillo con `==`: sin espacio justo después del `==` de apertura ni justo antes del de cierre.
- **Un resaltado no pasa de una línea del archivo.** Si un párrafo ocupa varias líneas, resalta cada línea por separado.
- No anides resaltados ni los pongas dentro de código (`` `...` `` o bloques ```` ``` ````), donde no se pintan.
- Las marcas de bloque van fuera: `## ==Título==`, `- ==elemento==`, `> ==cita==`, no `==## Título==`.

## Cómo proponer cambios

- Por defecto **marca y explica, no reescribas**: resalta el fragmento y explica en el chat qué pasa y qué propones, citando el texto resaltado para que lo encuentre.
- Para dejar una propuesta en el propio texto, tacha lo viejo y pon lo nuevo en azul: `~~texto original~~ <mark class="azul">texto propuesto</mark>`.
- Para una nota en el documento, ponla en su propio párrafo y en azul: `<mark class="azul">Nota: …</mark>`.
- Corrige directamente solo si el usuario lo pide; en ese caso no hace falta resaltar, salvo que pida ver qué cambiaste (entonces, en verde lo cambiado).
- Toca solo la parte que te ha pedido revisar y conserva los saltos de línea del archivo: cada párrafo suele ser una sola línea.
- Si te pide quitar los resaltados, deja el texto de dentro: cambia `==X==` por `X` y `<mark class="…">X</mark>` por `X`.

## Qué más se ve bien en ValleRead

- Negrita `**…**`, cursiva `*…*`, tachado `~~…~~`, código `` `…` ``, títulos `#`, citas `>`, listas, tablas, líneas `---` e imágenes con ruta relativa.
- Listas de tareas `- [ ] pendiente` / `- [x] hecho`: se ven como casillas que se pueden marcar. Sirven para una lista de pendientes de la revisión al final del documento.
- Enlaces a otros documentos de la carpeta con `[[Nombre del documento]]` o `[[Nombre|texto]]`.
- **No uses** comentarios `<!-- -->` ni otro HTML: ValleRead no admite HTML (salvo los `<mark>` de arriba) y los enseña como texto tal cual.

## Al editar el archivo

- ValleRead vigila los archivos: si el usuario no tiene cambios sin guardar, recarga el documento solo. Si los tiene, le pregunta qué versión quedarse. Guarda solo en cuanto deja de escribir un momento, así que basta con que no esté escribiendo mientras editas.
- ValleRead guarda una copia diaria de cada documento (botón de ajustes, abajo a la derecha › Abrir carpeta de copias), así que un cambio se puede deshacer.
- Los recuentos de palabras de ValleRead no cuentan las marcas de resaltado.
