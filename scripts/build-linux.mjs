#!/usr/bin/env node
// Portable, dependency-light Linux packaging. No application files are fetched here.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { flipFuses, FuseVersion, FuseV1Options, getCurrentFuseWire, FuseState } from '@electron/fuses';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(pkg.version)) throw new Error('Invalid package version');
const version = pkg.version;
const output = path.join(root, 'dist');
const name = `Clarune-${version}-linux-x64`;
const sourceName = `Clarune-${version}-source`;
const stage = path.join(output, name);
const sourceStage = path.join(output, sourceName);
const epoch = process.env.SOURCE_DATE_EPOCH || '1792800000';
if (!/^\d+$/.test(epoch)) throw new Error('SOURCE_DATE_EPOCH must be a Unix timestamp');
const sourceOnly = process.argv.includes('--source-only');

function command(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: root, encoding: 'utf8', stdio: 'pipe', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} failed (${result.status}): ${result.stderr || result.stdout}`);
  return result.stdout;
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, force: true, dereference: false, preserveTimestamps: false });
}

function fresh(directory) {
  if (path.dirname(directory) !== output) throw new Error('Refusing to clean outside the output folder');
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
}

function makeSource(destination) {
  for (const entry of ['src', 'assets', 'scripts', 'test', 'docs', 'package.json', 'package-lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md', 'README.zh-CN.md']) {
    const input = path.join(root, entry);
    if (fs.existsSync(input)) copy(input, path.join(destination, entry));
  }
  if (!fs.existsSync(path.join(destination, 'package-lock.json'))) throw new Error('A lockfile is required; run npm install first');
}

function copyProductionPackages(destination) {
  const copied = new Set();
  function add(name, fromDir) {
    const req = createRequire(path.join(fromDir, 'package.json'));
    let manifest;
    try {
      manifest = req.resolve(`${name}/package.json`);
    } catch {
      let parent = path.dirname(req.resolve(name));
      while (true) {
        const candidate = path.join(parent, 'package.json');
        if (fs.existsSync(candidate) && JSON.parse(fs.readFileSync(candidate, 'utf8')).name === name) { manifest = candidate; break; }
        const next = path.dirname(parent);
        if (next === parent) throw new Error(`Cannot resolve installed dependency ${name}`);
        parent = next;
      }
    }
    const metadata = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (copied.has(name)) return;
    copied.add(name);
    const target = path.join(destination, 'node_modules', name);
    copy(path.dirname(manifest), target);
    for (const dependency of Object.keys(metadata.dependencies || {})) add(dependency, path.dirname(manifest));
  }
  for (const dependency of Object.keys(pkg.dependencies || {})) add(dependency, root);
  return [...copied];
}

function archive(directory, basename) {
  const gzipPath = path.join(output, `${basename}.tar.gz`);
  command('python3', [path.join(root, 'scripts', 'package-archive.py'), directory, gzipPath, epoch]);
  return gzipPath;
}

fs.mkdirSync(output, { recursive: true });
fresh(sourceStage);
makeSource(sourceStage);
const files = [archive(sourceStage, sourceName)];

if (!sourceOnly) {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('This build packages Linux x86_64. Use --source-only on another host.');
  const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(path.join(electronDist, 'electron'))) throw new Error('Electron binary missing. Run npm ci with access to official Electron release downloads.');
  fresh(stage);
  copy(electronDist, stage);
  for (const entry of fs.readdirSync(stage)) if (entry.startsWith('.electron.')) fs.rmSync(path.join(stage,entry),{force:true});
  fs.renameSync(path.join(stage, 'electron'), path.join(stage, 'clarune-bin'));
  const fuseSettings = {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  };
  await flipFuses(path.join(stage, 'clarune-bin'), fuseSettings);
  const fuseWire = await getCurrentFuseWire(path.join(stage, 'clarune-bin'));
  for (const key of [FuseV1Options.RunAsNode, FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseV1Options.EnableNodeCliInspectArguments, FuseV1Options.GrantFileProtocolExtraPrivileges]) {
    if (fuseWire[key] !== FuseState.DISABLE) throw new Error(`Failed to disable Electron fuse ${key}`);
  }
  fs.rmSync(path.join(stage, 'resources', 'default_app.asar'), { force: true });
  const application = path.join(stage, 'resources', 'app');
  fs.mkdirSync(application, { recursive: true });
  for (const entry of ['src', 'assets']) copy(path.join(root, entry), path.join(application, entry));
  const appPackage = { name: pkg.name, productName: 'Clarune', version, description: pkg.description, main: pkg.main, author: pkg.author, license: pkg.license, dependencies: pkg.dependencies };
  fs.writeFileSync(path.join(application, 'package.json'), `${JSON.stringify(appPackage, null, 2)}\n`);
  const productionPackages = copyProductionPackages(application);
  copy(path.join(root, 'LICENSE'), path.join(application, 'LICENSE'));
  for (const entry of ['README.md', 'README.zh-CN.md', 'THIRD_PARTY_NOTICES.md']) copy(path.join(root, entry), path.join(stage, entry));
  copy(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE-CLARUNE'));
  copy(path.join(root, 'docs'), path.join(stage, 'docs'));
  copy(path.join(root, 'assets', 'icon.svg'), path.join(stage, 'clarune.svg'));
  copy(path.join(root, 'assets', 'icon.png'), path.join(stage, 'clarune.png'));
  copy(path.join(root, 'scripts', 'launch-linux.sh'), path.join(stage, 'clarune'));
  copy(path.join(root, 'scripts', 'install-user.sh'), path.join(stage, 'install-user.sh'));
  copy(path.join(root, 'scripts', 'uninstall-user.sh'), path.join(stage, 'uninstall-user.sh'));
  for (const executable of ['clarune', 'clarune-bin', 'install-user.sh', 'uninstall-user.sh']) fs.chmodSync(path.join(stage, executable), 0o755);
  if (fs.existsSync(path.join(stage, 'chrome-sandbox'))) fs.chmodSync(path.join(stage, 'chrome-sandbox'), 0o755);
  makeSource(path.join(stage, 'source'));
  const engineVersion = fs.readFileSync(path.join(electronDist, 'version'), 'utf8').trim();
  fs.writeFileSync(path.join(stage, 'BUILD-INFO.json'), `${JSON.stringify({ product: 'Clarune', version, target: 'linux-x64', electron: engineVersion, sourceDateEpoch: Number(epoch), productionPackages, builtUsingNode: process.version, sandboxDisabled: false, disabledFuses: ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments', 'GrantFileProtocolExtraPrivileges'], releaseStatus: 'beta-internal' }, null, 2)}\n`);
  files.unshift(archive(stage, name));
}

const sums = files.map(filename => `${crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')}  ${path.basename(filename)}`).join('\n') + '\n';
fs.writeFileSync(path.join(output, 'SHA256SUMS'), sums);
for (const filename of files) console.log(`${filename} (${(fs.statSync(filename).size / 1024 / 1024).toFixed(1)} MiB)`);
console.log(path.join(output, 'SHA256SUMS'));
