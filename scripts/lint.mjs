import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScanner, SyntaxKind } from 'typescript/unstable/ast';

const capabilities = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
  'getUserMedia', 'getDisplayMedia', 'sendBeacon']);

export function lintSource(filename, text) {
  const failures = [];
  const report = (position, message) => failures.push(`${filename}:${text.slice(0, position).split('\n').length}: ${message}`);
  const scanner = createScanner(true, undefined, text);
  let token;
  let importStart = -1;
  let typeOnly = false;
  while ((token = scanner.scan()) !== SyntaxKind.EndOfFile) {
    const value = scanner.getTokenValue() || scanner.getTokenText();
    const position = scanner.getTokenStart();
    if (capabilities.has(value)) report(position, `browser capability ${value} is outside the local album contract`);
    if (token === SyntaxKind.StringLiteral && /^(?:https?:|\/\/|[A-Za-z]:[\\/])/.test(value)) {
      report(position, 'runtime resources must use project, data, or blob URLs');
    }
    if (token === SyntaxKind.ImportKeyword) { importStart = position; typeOnly = false; }
    if (importStart >= 0 && token === SyntaxKind.TypeKeyword) typeOnly = true;
    if (importStart >= 0 && token === SyntaxKind.StringLiteral) {
      const specifier = value;
      if (!specifier.startsWith('.') && specifier !== 'three' && !specifier.startsWith('three/')) {
        report(position, `unapproved runtime import: ${specifier}`);
      }
      if (filename.replaceAll('\\', '/').includes('/scene/') && specifier.includes('/ui/')) {
        report(position, 'scene modules cannot depend on UI modules');
      }
      if (filename.replaceAll('\\', '/').includes('/ui/') && specifier.includes('/scene/') && !typeOnly) {
        report(position, 'UI reaches scene behavior through typed action callbacks');
      }
      importStart = -1;
    }
  }
  return failures;
}

export function lintProject(root = process.cwd()) {
  const failures = [];
  function scan(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) scan(path);
      else if (path.endsWith('.ts')) failures.push(...lintSource(relative(root, path), readFileSync(path, 'utf8')));
      else if (path.endsWith('.css') && /(?:url\(\s*['"]?|@import\s*['"])(?:https?:|\/\/)/i.test(readFileSync(path, 'utf8'))) {
        failures.push(`${relative(root, path)}: external CSS resource`);
      }
    }
  }
  scan(join(root, 'src'));
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  if (/(?:src|href)\s*=\s*['"](?:https?:|\/\/)/i.test(html)) failures.push('index.html: external runtime resource');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const compiler = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  if (pkg.type !== 'module' || !compiler.compilerOptions.strict || !compiler.compilerOptions.noEmit) {
    failures.push('strict TypeScript ESM compilation is required');
  }
  if (Object.keys(pkg.dependencies).some((name) => name !== 'three')) failures.push('new runtime dependencies require updating the contract checks');
  return failures;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const failures = lintProject();
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
  else console.log('Local resources, browser capabilities, module boundaries, and strict ESM: passed');
}
