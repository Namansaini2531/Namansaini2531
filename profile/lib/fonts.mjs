import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import subsetFont from 'subset-font';

const require = createRequire(import.meta.url);
const FONTS_DIR = path.join(path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json')), 'files');

let regularBufPromise = null;
let boldBufPromise = null;

function loadFontBuffers() {
  if (!regularBufPromise) {
    regularBufPromise = fs.readFile(path.join(FONTS_DIR, 'jetbrains-mono-latin-400-normal.woff2'));
  }
  if (!boldBufPromise) {
    boldBufPromise = fs.readFile(path.join(FONTS_DIR, 'jetbrains-mono-latin-700-normal.woff2'));
  }
  return Promise.all([regularBufPromise, boldBufPromise]);
}

function uniqueChars(str) {
  return Array.from(new Set([...String(str || ''), ' '])).join('');
}

export async function buildFontCss({ regular = '', bold = '' }) {
  const [regBuf, boldBuf] = await loadFontBuffers();
  const rules = [];

  const regChars = uniqueChars(regular);
  if (regChars.length > 0) {
    const subReg = await subsetFont(regBuf, regChars, { targetFormat: 'woff2' });
    rules.push(`@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400;
  src: url("data:font/woff2;base64,${subReg.toString('base64')}") format('woff2');
}`);
  }

  const boldChars = uniqueChars(bold);
  if (boldChars.length > 0) {
    const subBold = await subsetFont(boldBuf, boldChars, { targetFormat: 'woff2' });
    rules.push(`@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 700;
  src: url("data:font/woff2;base64,${subBold.toString('base64')}") format('woff2');
}`);
  }

  return rules.join('\n');
}

export function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function truncate(text, maxLen) {
  const str = String(text ?? '');
  if (str.length <= maxLen) return str;
  return str.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

export function wrapLines(text, maxChars, maxLines = 2) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  if (lines.length < maxLines && current) {
    const remaining = words.slice(usedWords).join(' ');
    lines.push(truncate(remaining || current, maxChars));
  } else if (lines.length === maxLines) {
    lines[maxLines - 1] = truncate(lines[maxLines - 1], maxChars);
  }
  return lines;
}
