// Serve PDF.js and its matching worker locally, under the app's own CSP.
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
const dest = path.join(__dirname, '../public/vendor');
fs.mkdirSync(dest, { recursive: true });
for (const file of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) {
  fs.copyFileSync(path.join(root, file), path.join(dest, path.basename(file)));
}
