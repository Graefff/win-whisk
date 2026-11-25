import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

function detectBumpFromCommit() {
  const msg = execSync('git log -1 --pretty=%B', { encoding: 'utf8' });
  if (/BREAKING CHANGE/i.test(msg) || /^[a-z]+(\([^)]+\))?!:/m.test(msg)) {
    return 'major';
  }
  if (/^feat(\([^)]+\))?:/m.test(msg)) {
    return 'minor';
  }
  return 'patch';
}

const args = process.argv.slice(2);
const shouldTag = args.includes('--tag');
const fromCommit = args.includes('--from-commit');
const explicitBump = args.find((a) => ['patch', 'minor', 'major'].includes(a));
const bumpType = fromCommit
  ? detectBumpFromCommit()
  : (explicitBump ?? 'patch');

const root = process.cwd();
const tauriConfPath = resolve(root, 'src-tauri/tauri.conf.json');
const cargoTomlPath = resolve(root, 'src-tauri/Cargo.toml');
const pkgJsonPath = resolve(root, 'package.json');

const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
const [maj, min, pat] = tauriConf.version.split('.').map(Number);

const nextVersion =
  bumpType === 'major'
    ? `${maj + 1}.0.0`
    : bumpType === 'minor'
      ? `${maj}.${min + 1}.0`
      : `${maj}.${min}.${pat + 1}`;

tauriConf.version = nextVersion;
writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`);

const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
pkgJson.version = nextVersion;
writeFileSync(pkgJsonPath, `${JSON.stringify(pkgJson, null, 2)}\n`);

const cargoToml = readFileSync(cargoTomlPath, 'utf8');
const updatedCargo = cargoToml.replace(
  /^version = "[^"]+"/m,
  `version = "${nextVersion}"`,
);
writeFileSync(cargoTomlPath, updatedCargo);

console.log(nextVersion);

if (shouldTag) {
  execSync(
    'git add package.json src-tauri/Cargo.toml src-tauri/tauri.conf.json',
    { stdio: 'inherit' },
  );
  execSync(`git commit -m "chore(release): v${nextVersion}"`, {
    stdio: 'inherit',
  });
  execSync(`git tag v${nextVersion}`, { stdio: 'inherit' });
  execSync('git push --follow-tags', { stdio: 'inherit' });
}
