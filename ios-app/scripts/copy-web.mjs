// Copies the web app (repo root) into ios-app/www so Capacitor can bundle it.
// The web app has no build step, so this is a plain copy. Same code, same
// rules (js/game.js), same sync merge (js/sync.js) as the website.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, '..', 'www');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const p of ['index.html', 'css', 'js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']) {
  cpSync(join(root, p), join(out, p), { recursive: true });
}
// No service worker inside the app: the files are already on the phone.
console.log('copied web app to', out);
