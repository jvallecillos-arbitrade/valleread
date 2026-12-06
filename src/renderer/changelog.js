// Novedades de cada versión (la más nueva arriba). Cada versión publicada lleva aquí su entrada,
// además de subir "version" en package.json.
export const CHANGELOG = [
  {
    version: '1.3.3', date: '6 de diciembre de 2026', title: 'Escribir al final de un resaltado',
    items: [
      'Escribir un espacio al final de un resaltado amarillo, una negrita o un tachado ya no hace aparecer el código, y si sigues escribiendo, lo nuevo continúa con ese formato, como en Word.',
      'Intro en medio de un resaltado o una negrita lo cierra en esa línea y lo continúa en la siguiente; al final, simplemente pasa a la línea siguiente.',
      'Borrar la última palabra de un resaltado tampoco deja el código a la vista.'
    ]
  },
  {
    version: '1.3.2', date: '6 de diciembre de 2026', title: 'Borrar sin que salga el código',
    items: [
      'Si borras un trozo que coge el principio o el final de un resaltado, una negrita, una cursiva o un enlace, ya no aparece el código: el formato sigue en lo que queda.',
      'Si borras todo el texto de un resaltado o de una negrita, se va el formato entero. Si escribes encima de un trozo resaltado, lo nuevo sale resaltado.'
    ]
  },
  {
    version: '1.3.1', date: '6 de diciembre de 2026', title: 'Selección sobre resaltados',
    items: [
      'Al seleccionar texto resaltado en color, la selección ya se ve (antes el color del resaltado la tapaba).'
    ]
  },
  {
    version: '1.3.0', date: '6 de diciembre de 2026', title: 'Barra de formato',
    items: [
      'Encima del documento, al editar, hay una barra para dar formato sin ver el código: estilo del párrafo (texto normal o título), negrita, cursiva, tachado, resaltado en colores, listas con viñetas, numeradas y de tareas, cita, enlace y quitar formato.',
      'Las marcas de Markdown (#, **, ==, <mark>…) ya no aparecen tampoco en la línea en la que escribes: se ve el texto como quedará. El cursor salta por encima de ellas y el Retroceso borra letras, no marcas. Al principio de un título, una lista o una cita, el Retroceso la quita.',
      'Si prefieres ver las marcas mientras escribes, pulsa «Ver marcas» a la derecha de la barra (o en Ajustes).',
      'Ctrl+B, Ctrl+I y Ctrl+Mayús+X ponen o quitan negrita, cursiva y tachado aunque el cursor esté en medio de la palabra; Ctrl+K pide la dirección del enlace en una ventana.'
    ]
  },
  {
    version: '1.2.0', date: '6 de diciembre de 2026', title: 'Resaltar en colores',
    items: [
      'Para revisar textos: selecciona un trozo y elige un color con el clic derecho › Resaltar (amarillo, verde, azul, rojo o morado). Sin seleccionar nada se resalta la línea entera.',
      'Ctrl+Mayús+H resalta con el último color elegido; pulsado sobre un resaltado del mismo color, lo quita. «Quitar resaltado» está en el mismo menú.',
      'Los resaltados se ven al editar y al leer, y se guardan en el propio archivo: el amarillo como ==texto==, que entienden Obsidian, Typora y otros, y los demás colores como <mark class="verde">texto</mark>.'
    ]
  },
  {
    version: '1.1.2', date: '4 de diciembre de 2026', title: 'Nombre en «Abrir con»',
    items: [
      'En «Abrir con» y en Aplicaciones predeterminadas sale como «ValleRead» en lugar de su descripción.'
    ]
  },
  {
    version: '1.1.1', date: '4 de diciembre de 2026', title: 'Lector predeterminado de Markdown',
    items: [
      'ValleRead aparece en Configuración › Aplicaciones predeterminadas y en «Abrir con» para los .md y .txt, y se puede elegir como programa para abrirlos siempre.',
      'Los .txt siguen abriéndose con el programa que tuvieras (la 1.1.0 se ponía delante del Bloc de notas).'
    ]
  },
  {
    version: '1.1.0', date: '2 de diciembre de 2026', title: 'Avisos de versiones nuevas',
    items: [
      'ValleRead mira una vez al día si hay una versión nueva y lo avisa arriba, con un botón para instalarla sin ir a la web.',
      'Nueva ventana «Acerca de ValleRead y novedades» (botón de ajustes, abajo a la derecha), con la versión instalada y lo que trae cada versión.',
      'Después de actualizar se enseñan las novedades una vez.',
      'El aviso se puede desactivar en Ajustes.'
    ]
  },
  {
    version: '1.0.0', date: '29 de noviembre de 2026', title: 'Primera versión',
    items: [
      'Índice de carpetas con recuento de palabras, pestañas y edición híbrida de Markdown.',
      '«Leer seguido» de una carpeta, buscar y reemplazar en todos los documentos, enlaces [[ ]] y esquema.',
      'Guardado automático, copia diaria de cada documento y recarga cuando otro programa lo cambia.'
    ]
  }
];
