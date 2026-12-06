export type IoFinding = { kind: string; match: string };

const PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: 'import de runtime', re: /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]+['"]/gm },
  { kind: 'import de efecto lateral', re: /^\s*import\s+['"][^'"]+['"]/gm },
  { kind: 'reexport', re: /^\s*export\s+(?!type\b)[\s\S]*?from\s+['"][^'"]+['"]/gm },
  { kind: 'import dinamico', re: /\bimport\s*\(/g },
  { kind: 'require', re: /\brequire\s*\(/g },
  { kind: 'red', re: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|navigator)\b/g },
  { kind: 'reloj', re: /\bDate\b|\bperformance\b|\bhrtime\b|\bIntl\b/g },
  { kind: 'aleatoriedad', re: /\bMath\s*(?:\.\s*random\b|\[)|\bcrypto\b/g },
  { kind: 'aleatoriedad (alias)', re: /\bMath\b(?!\s*\.)/g },
  { kind: 'entorno', re: /\bprocess\b|\bglobalThis\b|\b__dirname\b|\b__filename\b|\bDeno\b|\bBun\b/g },
  { kind: 'consola', re: /\bconsole\b/g },
  { kind: 'almacenamiento del navegador', re: /\blocalStorage\b|\bsessionStorage\b/g },
  { kind: 'DOM', re: /\bImage\b/g },
  { kind: 'import.meta', re: /\bimport\s*\.\s*meta\b/g },
  { kind: 'stack trace', re: /\.stack\b/g },
];

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

export function findImpurities(code: string): IoFinding[] {
  const source = stripComments(code);
  const findings: IoFinding[] = [];
  for (const { kind, re } of PATTERNS) {
    for (const match of source.matchAll(re)) {
      findings.push({ kind, match: match[0].trim().slice(0, 80) });
    }
  }
  return findings;
}
