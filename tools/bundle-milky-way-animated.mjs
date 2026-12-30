// Puts the app build of Milky Way Animated into the app.
//   node tools/bundle-milky-way-animated.mjs [path/to/milky-way-animated.app.user.js]
// Without a path it builds the source repo next to this one first. The phone's own settings are part of that source.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const repo = here('../../Milky-Way-Animated/');
let source = process.argv[2];
if (!source) {
    if (!existsSync(repo + 'build.mjs')) { console.error(`No Milky Way Animated source at ${repo}. Name the built file instead.`); process.exit(1); }
    execFileSync(process.execPath, [repo + 'build.mjs', 'app'], { stdio: 'inherit' });
    source = repo + 'dist/milky-way-animated.app.user.js';
}
const code = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
if (!code.includes("const BUILD = 'app';")) { console.error(`${source} is not the app build`); process.exit(1); }
new vm.Script(code); // does it parse?
writeFileSync(here('../app/src/main/assets/bundled/milky-way-animated.user.js'), code);
console.log(`Bundled version ${/@version\s+(\S+)/.exec(code)[1]}, ${Math.round(code.length / 1024)} KB`);
