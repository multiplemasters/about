// Bundles everything (three.js + src/ + your photo, if assets/photo.* exists) into ONE html file:
//   npm run build   ->   dist/locket.html
// Handy for dropping on any static host, or opening straight from a phone's files app.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const result = await build({
  entryPoints: [join(root, 'src/main.js')],
  bundle: true, minify: true, format: 'iife', globalName: 'LocketApp', write: false, target: 'es2020',
  alias: { 'three/addons': join(root, 'node_modules/three/examples/jsm') },
  absWorkingDir: root,
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

let photo = '';
for (const [name, mime] of [['photo.jpg', 'image/jpeg'], ['photo.jpeg', 'image/jpeg'], ['photo.png', 'image/png'], ['photo.webp', 'image/webp']]) {
  try { const p = join(root, 'assets', name); await access(p); photo = `window.__LOCKET_PHOTO__=${JSON.stringify(`data:${mime};base64,` + (await readFile(p)).toString('base64'))};`; break; } catch {}
}

let html = await readFile(join(root, 'index.html'), 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, '');
html = html.replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script>${photo}\n${js}
(function(){var hint=document.getElementById('hint');
var app=LocketApp.mountLocket(document.getElementById('stage'),{overlay:document.getElementById('overlay'),onFirstInteract:function(){hint.classList.add('gone')}});
if(new URLSearchParams(location.search).has('debug'))window.__locket=app;})();
</script>`);
await mkdir(join(root, 'dist'), { recursive: true });
await writeFile(join(root, 'dist/locket.html'), html);
console.log('dist/locket.html', (html.length / 1024).toFixed(0) + ' KB', photo ? '(with photo)' : '(placeholder photo)');
