// Novedades de cada versión (la más nueva arriba). Cada versión publicada lleva aquí su entrada,
// además de subir "version" en package.json.
export const CHANGELOG = [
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
