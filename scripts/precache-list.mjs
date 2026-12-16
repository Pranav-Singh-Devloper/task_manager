// Lists every built file of the app (.next/static) in public/precache.json, so the service worker can save the
// whole app on the device after each update: then every screen opens without the server, even ones never opened
// before (the calendar, Admin). Runs after `next build`.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = '.next/static';
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(`/_next/static/${path.slice(root.length + 1).split('\\').join('/')}`);
  }
};
walk(root);
const build = readFileSync('.next/BUILD_ID', 'utf8').trim();
writeFileSync('public/precache.json', JSON.stringify({ build, files: files.sort() }));
console.log(`precache.json: ${files.length} files for build ${build}`);
