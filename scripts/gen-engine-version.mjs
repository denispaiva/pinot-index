// Genera src/engineVersion.ts con la versión de package.json, antes de `tsc`,
// para que lib/*.js y lib/*.d.ts salgan del mismo valor. No usa Git ni red, y
// el consumidor no necesita el checkout del productor. El archivo generado no
// se versiona: la única fuente del número es package.json.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`package.json version inválida: ${JSON.stringify(version)}`);
  process.exit(1);
}
const out = `// Generado por scripts/gen-engine-version.mjs desde package.json. No editar.
// Identifica el binario del motor que calculó un resultado (docs/versioning.md).
export const ENGINE_VERSION = ${JSON.stringify(version)};
`;
writeFileSync(new URL('../src/engineVersion.ts', import.meta.url), out);
console.log(`ENGINE_VERSION = ${version}`);
