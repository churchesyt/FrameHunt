import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/ui.js'], bundle: true, outfile: 'dist/app.js', format: 'esm', target: 'es2022' });
const files = ['index.html', 'style.css', 'manifest.webmanifest', 'assets'];
await Promise.all(files.map(file => cp(file, 'dist/' + file, { recursive: true })));
const shell = ['index.html', 'style.css', 'manifest.webmanifest', 'assets/icon-192.png', 'assets/icon-512.png', 'app.js'];
const hash = createHash('sha256');
for (const file of shell) hash.update(await readFile('dist/' + file));
const worker = await readFile('src/sw.js', 'utf8');
await writeFile('dist/sw.js', worker.replace('__VERSION__', hash.digest('hex').slice(0, 16)).replace('__SHELL__', JSON.stringify(shell)));
