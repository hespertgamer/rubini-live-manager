import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const version = '159.0.8154.112';
const sha256 = '15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31';
const archive = 'dist/chrome-' + version + '.zip';
const directory = 'dist/chrome-win64';
const marker = directory + '/.version';

const installed = await readFile(marker, 'utf8').catch(() => '');
if (installed === version && await stat(directory + '/chrome.exe').catch(() => null)) process.exit(0);

await mkdir('dist', { recursive: true });
async function verified() {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  return hash.digest('hex') === sha256;
}
if (!await verified().catch(() => false)) {
  const url = 'https://storage.googleapis.com/chrome-for-testing-public/' + version + '/win64/chrome-win64.zip';
  execFileSync('curl.exe', ['-fLsS', '--retry', '2', url, '-o', archive], { stdio: 'inherit' });
  if (!await verified()) throw new Error('O SHA-256 do Chrome Test diverge do esperado.');
}
const staging = 'dist/chrome-' + process.pid;
await mkdir(staging);
execFileSync('tar.exe', ['-xf', archive, '-C', staging], { stdio: 'inherit' });
if (installed) await rename(directory, staging + '/previous');
await rename(staging + '/chrome-win64', directory);
await writeFile(marker, version);
