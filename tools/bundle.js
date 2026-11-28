// Empaqueta la interfaz (JavaScript y CSS) en dist/ con esbuild
const esbuild = require('esbuild');
const path = require('path');

const root = path.join(__dirname, '..');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src/renderer/app.js'), path.join(root, 'src/renderer/styles.css')],
  bundle: true,
  outdir: path.join(root, 'dist'),
  format: 'iife',
  target: 'chrome120',
  minify: true,
  sourcemap: false,
  loader: { '.woff2': 'file', '.woff': 'file' },
  assetNames: 'fonts/[name]',
  logLevel: 'warning'
});
console.log('Interfaz empaquetada en dist/');
