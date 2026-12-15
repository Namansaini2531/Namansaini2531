import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAvatarGrid, mixHex } from './lib/avatar.mjs';
import {
  computeLanguageGrid,
  computeStreaks,
  formatShortDate,
  loadGithubData,
} from './lib/data.mjs';
import { buildFontCss, truncate, wrapLines, xmlEscape } from './lib/fonts.mjs';
import { renderIcon } from './lib/icons.mjs';
import { buildPixelTextMask } from './lib/pixelFont.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_PATH = path.join(__dirname, 'data', 'github.json');
const CARDS_DIR = path.join(__dirname, 'cards');
const README_PATH = path.join(ROOT_DIR, 'README.md');

const THEMES = ['light', 'dark'];

function delayClasses(maxDelay = 1.8, step = 0.05) {
  const count = Math.ceil(maxDelay / step) + 1;
  const lines = [];
  for (let i = 0; i < count; i++) {
    lines.push(`.d${i} { animation-delay: ${(i * step).toFixed(2)}s; }`);
  }
  return { count, css: lines.join('\n') };
}

function delayClass(seconds, maxDelay = 1.8, step = 0.05) {
  const clamped = Math.max(0, Math.min(maxDelay, seconds));
  return `d${Math.round(clamped / step)}`;
}

function seededUnit(seed) {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function wrapSvg({ width, height, title, themeColors, fontCss, extraCss, body }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${xmlEscape(title)}">
  <title>${xmlEscape(title)}</title>
  <style>
${fontCss}
    text {
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .sq {
      transform-box: fill-box;
      transform-origin: center;
    }
${extraCss}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
      }
      .anim-hide-reduced {
        opacity: 0 !important;
      }
      .anim-show-reduced {
        opacity: 1 !important;
        transform: none !important;
        stroke-dashoffset: 0 !important;
      }
    }
  </style>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="14" fill="${themeColors.card}" stroke="${themeColors.border}" stroke-width="1.5"/>
${body}
</svg>
`;
}

function renderSampleBadge(xRight, y, themeColors) {
  const w = 96;
  const h = 22;
  const x = xRight - w;
  return `
  <g transform="translate(${x}, ${y})">
    <rect x="0" y="0" width="${w}" height="${h}" rx="5" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1"/>
    <text x="${w / 2}" y="14.5" text-anchor="middle" font-size="10.5" font-weight="700" fill="${themeColors.secondaryText}">Sample data</text>
  </g>`;
}

function validateSvg(svgText, fileName) {
  if (!svgText.includes('<svg ') || !svgText.trim().endsWith('</svg>')) {
    throw new Error(`Invalid SVG wrapper in ${fileName}`);
  }
  if (/<script\b/i.test(svgText)) {
    throw new Error(`Forbidden <script> tag in ${fileName}`);
  }
  if (/:hover\b/i.test(svgText)) {
    throw new Error(`Forbidden :hover rule in ${fileName}`);
  }
  if (/https?:\/\/[^\s"'<>]+/i.test(svgText.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, ''))) {
    throw new Error(`External URL found inside SVG ${fileName}`);
  }
  if (!svgText.includes('data:font/woff2;base64,')) {
    throw new Error(`Missing embedded base64 font in ${fileName}`);
  }
  if (!svgText.includes('prefers-reduced-motion')) {
    throw new Error(`Missing prefers-reduced-motion rule in ${fileName}`);
  }

  // Basic balanced tag check for key structural SVG elements
  const selfClosingOrVoid = /<([a-zA-Z0-9:-]+)(?:\s[^>]*)?\/>/g;
  const stripped = svgText
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(selfClosingOrVoid, '');
  const openMatches = stripped.match(/<([a-zA-Z0-9:-]+)(?:\s[^>]*)?>/g) || [];
  const closeMatches = stripped.match(/<\/([a-zA-Z0-9:-]+)>/g) || [];
  if (openMatches.length !== closeMatches.length) {
    throw new Error(
      `Unbalanced XML tags in ${fileName}: ${openMatches.length} open vs ${closeMatches.length} close`
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 1. HEADER CARD (1280 x 420)                                                */
/* -------------------------------------------------------------------------- */
async function renderHeaderCard({ config, avatar, theme, themeColors }) {
  const width = 1280;
  const height = 420;
  const nameText = String(config.headerName || 'NAMAN').toUpperCase();
  const roleText = String(config.role || 'Student');
  const locationText = String(config.location || 'India');
  const handleText = `@${config.username}`;
  const captionText = `github.com/${config.username} · contribution-graph profile`;

  const fontCss = await buildFontCss({
    regular: `${handleText}${captionText}`,
    bold: `${roleText}${locationText}${handleText}`,
  });

  // Left: 40x40 face portrait
  const avatarX0 = 40;
  const avatarY0 = 40;
  const avatarPitch = 8.5;
  const avatarSq = 7.2;
  const avatarShades = avatar.shades[theme];
  const avatarBgOpacity = theme === 'light' ? '0.45' : '0.4';

  const avatarRects = [];
  for (const cell of avatar.cells) {
    const px = (avatarX0 + cell.x * avatarPitch).toFixed(1);
    const py = (avatarY0 + cell.y * avatarPitch).toFixed(1);
    const d = delayClass(((cell.x + cell.y) / 78) * 1.45, 2.2, 0.05);
    if (cell.shadeIndex === 0) {
      avatarRects.push(
        `    <rect x="${px}" y="${py}" width="${avatarSq}" height="${avatarSq}" rx="1.8" fill="${themeColors.squares[0]}" fill-opacity="${avatarBgOpacity}" class="sq pop ${d}"/>`
      );
    } else {
      const fill = avatarShades[cell.shadeIndex - 1];
      avatarRects.push(
        `    <rect x="${px}" y="${py}" width="${avatarSq}" height="${avatarSq}" rx="1.8" fill="${fill}" class="sq pop ${d}"/>`
      );
    }
  }

  // Right: 5x7 pixel font name inside random contribution graph
  const mask = buildPixelTextMask(nameText);
  const padX = Math.max(4, Math.floor((41 - mask.cols) / 2));
  const padY = 2;
  const gridCols = Math.max(39, mask.cols + padX * 2);
  const gridRows = mask.rows + padY * 2;
  const maxGridW = 784;
  const pitch = Math.min(19, Math.floor((maxGridW / gridCols) * 10) / 10);
  const sqSize = +(pitch * 0.81).toFixed(1);
  const gridW = gridCols * pitch;
  const gridH = gridRows * pitch;
  const gridX0 = Math.round(434 + (maxGridW - gridW) / 2);
  const gridY0 = 50;

  const nameSet = new Set();
  const bgCells = [];
  const nameCells = [];

  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const mr = r - padY;
      const mc = c - padX;
      const isName =
        mr >= 0 &&
        mr < mask.rows &&
        mc >= 0 &&
        mc < mask.cols &&
        mask.mask[mr][mc];

      const x = +(gridX0 + c * pitch).toFixed(1);
      const y = +(gridY0 + r * pitch).toFixed(1);
      const roll = seededUnit(r * 131 + c * 17 + 7);
      const randLevel = roll > 0.82 ? 3 : roll > 0.58 ? 2 : roll > 0.34 ? 1 : 0;

      // Base contribution square (every cell starts as part of random contribution graph)
      const bgDelay = delayClass((c / gridCols) * 0.75 + seededUnit(r * 31 + c) * 0.25, 2.2, 0.05);
      bgCells.push(
        `    <rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${themeColors.squares[randLevel]}" class="sq grid-bg ${bgDelay}"/>`
      );

      if (isName) {
        nameSet.add(`${r},${c}`);
        // Name squares light up from left to right
        const colDelay = 0.65 + (c / Math.max(1, gridCols - 1)) * 1.25;
        const nd = delayClass(colDelay, 2.2, 0.05);
        nameCells.push({ x, y, nd });
      }
    }
  }

  const nameLightColor = themeColors.squares[4];
  const sweepStopColor = theme === 'light' ? '#FFF8F3' : '#FFFFFF';
  const sweepOpacity = theme === 'light' ? '0.68' : '0.52';

  const nameLitRects = nameCells
    .map(
      (cell) =>
        `    <rect x="${cell.x}" y="${cell.y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${nameLightColor}" class="sq name-lit ${cell.nd}"/>`
    )
    .join('\n');

  const nameClipRects = nameCells
    .map(
      (cell) =>
        `      <rect x="${cell.x}" y="${cell.y}" width="${sqSize}" height="${sqSize}" rx="3"/>`
    )
    .join('\n');

  // Role & location pills underneath
  const metaY = 294;
  const pillRoleW = Math.max(120, roleText.length * 10 + 46);
  const pillLocW = Math.max(110, locationText.length * 10 + 46);
  const pillHandleW = Math.max(160, handleText.length * 9 + 34);

  const body = `
  <defs>
    <clipPath id="name-clip">
${nameClipRects}
    </clipPath>
    <linearGradient id="sweep-grad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${sweepStopColor}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${sweepStopColor}" stop-opacity="${sweepOpacity}"/>
      <stop offset="100%" stop-color="${sweepStopColor}" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <!-- Subtle divider between portrait and name area -->
  <line x1="406" y1="42" x2="406" y2="378" stroke="${themeColors.border}" stroke-width="1.5"/>

  <!-- 40x40 Pixel Portrait -->
  <g>
${avatarRects.join('\n')}
  </g>

  <!-- Random Contribution Graph + Name Pixel Grid -->
  <g>
${bgCells.join('\n')}
${nameLitRects}
    <g clip-path="url(#name-clip)">
      <rect x="${gridX0 - 220}" y="${gridY0 - 20}" width="170" height="${gridH + 40}" fill="url(#sweep-grad)" transform="skewX(-18)" class="sweep-beam anim-hide-reduced"/>
    </g>
  </g>

  <!-- Role & Location -->
  <line x1="434" y1="276" x2="1220" y2="276" stroke="${themeColors.border}" stroke-width="1.2"/>
  <g class="meta-row">
    <g transform="translate(434, ${metaY})">
      <rect x="0" y="0" width="${pillRoleW}" height="38" rx="8" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1.2"/>
      <rect x="14" y="13" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
      <text x="36" y="24.5" font-size="15.5" font-weight="700" fill="${themeColors.text}">${xmlEscape(roleText)}</text>
    </g>
    <g transform="translate(${434 + pillRoleW + 14}, ${metaY})">
      <rect x="0" y="0" width="${pillLocW}" height="38" rx="8" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1.2"/>
      <rect x="14" y="13" width="12" height="12" rx="3" fill="${themeColors.squares[3]}"/>
      <text x="36" y="24.5" font-size="15.5" font-weight="700" fill="${themeColors.text}">${xmlEscape(locationText)}</text>
    </g>
    <g transform="translate(${434 + pillRoleW + pillLocW + 28}, ${metaY})">
      <rect x="0" y="0" width="${pillHandleW}" height="38" rx="8" fill="none" stroke="${themeColors.border}" stroke-width="1.2"/>
      <text x="${pillHandleW / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="${themeColors.secondaryText}">${xmlEscape(handleText)}</text>
    </g>
  </g>
  <text x="434" y="366" font-size="13" font-weight="400" fill="${themeColors.secondaryText}" class="meta-row">${xmlEscape(captionText)}</text>
`;

  const delays = delayClasses(2.2, 0.05);
  const extraCss = `
${delays.css}
    .pop {
      animation: popSquare 13s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .grid-bg {
      opacity: 0.36;
      animation: bgContrib 13s ease-in-out infinite both;
    }
    .name-lit {
      animation: nameLight 13s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .sweep-beam {
      opacity: 0;
      animation: softSweep 13s ease-in-out infinite;
    }
    .meta-row {
      animation: fadeMeta 13s ease-out infinite both;
      animation-delay: 1.3s;
    }
    @keyframes popSquare {
      0% { opacity: 0; transform: scale(0.2); }
      5% { opacity: 1; transform: scale(1.06); }
      8% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.2); }
      100% { opacity: 0; transform: scale(0.2); }
    }
    @keyframes bgContrib {
      0% { opacity: 0; transform: scale(0.35); }
      4% { opacity: 0.95; transform: scale(1); }
      10% { opacity: 0.95; }
      18% { opacity: 0.36; }
      82% { opacity: 0.36; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.35); }
      100% { opacity: 0; transform: scale(0.35); }
    }
    @keyframes nameLight {
      0% { opacity: 0; transform: scale(0.6); }
      4% { opacity: 1; transform: scale(1.12); }
      8% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.6); }
      100% { opacity: 0; transform: scale(0.6); }
    }
    @keyframes softSweep {
      0%, 19% { opacity: 0; transform: skewX(-18deg) translateX(0px); }
      22% { opacity: 1; }
      31% { opacity: 1; transform: skewX(-18deg) translateX(1080px); }
      33%, 55% { opacity: 0; transform: skewX(-18deg) translateX(0px); }
      58% { opacity: 1; }
      67% { opacity: 1; transform: skewX(-18deg) translateX(1080px); }
      69%, 100% { opacity: 0; transform: skewX(-18deg) translateX(1080px); }
    }
    @keyframes fadeMeta {
      0% { opacity: 0; }
      6% { opacity: 1; }
      80% { opacity: 1; }
      85% { opacity: 0; }
      100% { opacity: 0; }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: `${nameText} — ${roleText}, ${locationText}`,
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 2. ABOUT CARD (1280 x 320) — git log --graph                               */
/* -------------------------------------------------------------------------- */
async function renderAboutCard({ config, themeColors }) {
  const width = 1280;
  const entries = (config.about || []).slice(0, 5);
  const rowStep = 56;
  const startY = 98;
  const height = Math.max(260, startY + (entries.length - 1) * rowStep + 56);
  const lineLen = Math.max(40, (entries.length - 1) * rowStep);

  const headerTitle = 'git log --graph --oneline';
  const branchTag = 'main';
  const headRef = '(HEAD -> main)';

  const rows = entries.map((entry, idx) => {
    const msg = truncate(entry.message || '', 72);
    const date = truncate(entry.date || '', 16);
    const hash = crypto
      .createHash('sha1')
      .update(`${idx}:${msg}:${date}`)
      .digest('hex')
      .slice(0, 7);
    return { msg, date, hash, isHead: idx === 0 };
  });

  const allRegular = rows.map((r) => r.msg + r.date + r.hash).join('') + headerTitle;
  const allBold = headerTitle + branchTag + headRef + rows.map((r) => r.hash + r.date).join('');
  const fontCss = await buildFontCss({ regular: allRegular, bold: allBold });

  const nodeColors = [
    themeColors.squares[4],
    themeColors.squares[3],
    themeColors.squares[2],
    themeColors.squares[1],
    themeColors.squares[1],
  ];

  const rowsSvg = rows
    .map((row, idx) => {
      const y = startY + idx * rowStep;
      const d = delayClass(0.15 + idx * 0.35, 1.8, 0.05);
      const nodeColor = nodeColors[Math.min(idx, nodeColors.length - 1)];
      const headBadge = row.isHead
        ? `<text x="172" y="${y + 5}" font-size="14" font-weight="700" fill="${themeColors.squares[4]}">${xmlEscape(headRef)}</text>`
        : '';
      const msgX = row.isHead ? 308 : 172;
      const dateW = Math.max(78, row.date.length * 8.6 + 22);

      return `
  <g class="commit-row ${d}">
    ${
      row.isHead
        ? `<rect x="44" y="${y - 11}" width="22" height="22" rx="5" fill="${themeColors.card}" stroke="${themeColors.squares[4]}" stroke-width="1.5"/>`
        : ''
    }
    <rect x="48" y="${y - 7}" width="14" height="14" rx="3.5" fill="${nodeColor}"/>
    <text x="88" y="${y + 5}" font-size="14" font-weight="700" fill="${themeColors.squares[3]}">${xmlEscape(row.hash)}</text>
    ${headBadge}
    <text x="${msgX}" y="${y + 5}" font-size="14.5" font-weight="400" fill="${themeColors.text}">${xmlEscape(row.msg)}</text>
    <rect x="${1240 - dateW}" y="${y - 12}" width="${dateW}" height="24" rx="5" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1"/>
    <text x="${1240 - dateW / 2}" y="${y + 4}" text-anchor="middle" font-size="12" font-weight="700" fill="${themeColors.secondaryText}">${xmlEscape(row.date)}</text>
  </g>`;
    })
    .join('\n');

  const body = `
  <!-- Top terminal bar -->
  <path d="M 14 1.75 H ${width - 14} A 12.25 12.25 0 0 1 ${width - 1.75} 14 V 48 H 1.75 V 14 A 12.25 12.25 0 0 1 14 1.75 Z" fill="${themeColors.squares[0]}" fill-opacity="0.45"/>
  <line x1="1.5" y1="48" x2="${width - 1.5}" y2="48" stroke="${themeColors.border}" stroke-width="1.2"/>
  <rect x="28" y="18" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
  <rect x="46" y="18" width="12" height="12" rx="3" fill="${themeColors.squares[3]}"/>
  <rect x="64" y="18" width="12" height="12" rx="3" fill="${themeColors.squares[2]}"/>
  <text x="94" y="29" font-size="14" font-weight="700" fill="${themeColors.text}">${xmlEscape(headerTitle)}</text>
  <rect x="1174" y="13" width="66" height="22" rx="5" fill="${themeColors.card}" stroke="${themeColors.border}" stroke-width="1"/>
  <text x="1207" y="28" text-anchor="middle" font-size="12" font-weight="700" fill="${themeColors.squares[4]}">${xmlEscape(branchTag)}</text>

  <!-- Branch graph vertical line -->
  <line x1="55" y1="${startY}" x2="55" y2="${startY + lineLen}" stroke="${themeColors.border}" stroke-width="2.5" stroke-linecap="round"/>
  <line x1="55" y1="${startY}" x2="55" y2="${startY + lineLen}" stroke="${themeColors.squares[3]}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${lineLen + 4}" class="branch-draw anim-show-reduced"/>

${rowsSvg}
`;

  const delays = delayClasses(1.8, 0.05);
  const extraCss = `
${delays.css}
    .branch-draw {
      animation: drawBranch 12s cubic-bezier(0.22, 1, 0.36, 1) infinite;
    }
    .commit-row {
      animation: revealRow 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes drawBranch {
      0% { stroke-dashoffset: ${lineLen + 4}; opacity: 1; }
      14% { stroke-dashoffset: 0; opacity: 1; }
      82% { stroke-dashoffset: 0; opacity: 1; }
      87% { stroke-dashoffset: 0; opacity: 0; }
      100% { stroke-dashoffset: ${lineLen + 4}; opacity: 0; }
    }
    @keyframes revealRow {
      0% { opacity: 0; transform: translateX(-8px); }
      5% { opacity: 1; transform: translateX(0); }
      82% { opacity: 1; transform: translateX(0); }
      87% { opacity: 0; transform: translateX(0); }
      100% { opacity: 0; transform: translateX(-8px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: 'About — git log --graph',
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 3. STACK CARD (1280 x 324) — 8 square tiles per row                        */
/* -------------------------------------------------------------------------- */
async function renderStackCard({ config, themeColors }) {
  const width = 1280;
  const tools = (config.stack || []).slice(0, 16);
  const cols = 8;
  const rowsCount = Math.max(1, Math.ceil(tools.length / cols));
  const tileW = 136;
  const tileH = 112;
  const gap = 16;
  const x0 = 40;
  const y0 = 66;
  const height = y0 + rowsCount * tileH + (rowsCount - 1) * gap + 28;

  const heading = 'TECH STACK';
  const countLabel = `${tools.length} tools`;
  const toolNames = tools.map((t) => truncate(t.name || '', 12));

  const fontCss = await buildFontCss({
    regular: countLabel,
    bold: heading + countLabel + toolNames.join(''),
  });

  const tileFill = mixHex(themeColors.card, themeColors.squares[0], 0.52);

  const tilesSvg = tools
    .map((tool, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const x = x0 + c * (tileW + gap);
      const y = y0 + r * (tileH + gap);
      const d = delayClass(idx * 0.09, 1.8, 0.05);
      const label = toolNames[idx];
      const iconSvg = renderIcon(tool.icon || tool.name, {
        x: x + (tileW - 36) / 2,
        y: y + 22,
        size: 36,
        color: themeColors.text,
      });

      return `
  <g class="sq tile-flip ${d}">
    <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="10" fill="${tileFill}" stroke="${themeColors.border}" stroke-width="1.2"/>
    <rect x="${x + tileW - 16}" y="${y + 10}" width="6" height="6" rx="1.5" fill="${themeColors.squares[2]}"/>
    ${iconSvg}
    <text x="${x + tileW / 2}" y="${y + 88}" text-anchor="middle" font-size="13" font-weight="700" fill="${themeColors.text}">${xmlEscape(label)}</text>
  </g>`;
    })
    .join('\n');

  const body = `
  <rect x="40" y="25" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
  <text x="62" y="36" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(heading)}</text>
  <text x="1240" y="36" text-anchor="end" font-size="13" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(countLabel)}</text>
${tilesSvg}
`;

  const delays = delayClasses(1.8, 0.05);
  const extraCss = `
${delays.css}
    .tile-flip {
      animation: flipTile 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes flipTile {
      0% { opacity: 0; transform: scaleX(0.06) scaleY(0.92); }
      5% { opacity: 1; transform: scaleX(1.04) scaleY(1); }
      8% { opacity: 1; transform: scaleX(1) scaleY(1); }
      82% { opacity: 1; transform: scaleX(1) scaleY(1); }
      87% { opacity: 0; transform: scaleX(0.06) scaleY(0.92); }
      100% { opacity: 0; transform: scaleX(0.06) scaleY(0.92); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: `Tech Stack — ${tools.length} tools`,
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 4. STATS CARD (630 x 360) — Log-scale stacked block towers                 */
/* -------------------------------------------------------------------------- */
async function renderStatsCard({ config, data, themeColors }) {
  const width = 630;
  const height = 360;
  const heading = 'GITHUB STATS';
  const subtitle = `@${config.username} · ${data.followers} followers · log scale`;

  const metrics = [
    { label: 'Commits', value: data.commits ?? 0 },
    { label: 'PRs', value: data.pullRequests ?? 0 },
    { label: 'Issues', value: data.issues ?? 0 },
    { label: 'Stars', value: data.stars ?? 0 },
    { label: 'Repos', value: data.repos ?? 0 },
  ];

  const sampleText = data.isSample ? 'Sample data' : '';
  const fontCss = await buildFontCss({
    regular: subtitle + metrics.map((m) => m.label).join(''),
    bold: heading + sampleText + metrics.map((m) => String(m.value) + m.label).join(''),
  });

  const maxBlocks = 10;
  const blockW = 54;
  const blockH = 14;
  const pitchY = 18;
  const baseY = 304;
  const colPitch = 113;
  const firstCenter = 89;

  const towersSvg = metrics
    .map((m, colIdx) => {
      const cx = firstCenter + colIdx * colPitch;
      const bx = cx - blockW / 2;
      const val = Math.max(0, Number(m.value) || 0);
      const blocks =
        val === 0 ? 0 : Math.max(1, Math.min(maxBlocks, Math.round(1 + Math.log10(val + 1) * 2.7)));

      const blocksMarkup = [];
      // Faint guide slot at base when value === 0
      if (blocks === 0) {
        blocksMarkup.push(
          `    <rect x="${bx}" y="${baseY - blockH - 4}" width="${blockW}" height="${blockH}" rx="3.5" fill="none" stroke="${themeColors.border}" stroke-width="1.2" stroke-dasharray="4 3"/>`
        );
      }

      for (let b = 0; b < blocks; b++) {
        const by = baseY - (b + 1) * pitchY;
        const ratio = blocks === 1 ? 1 : b / (maxBlocks - 1);
        const shade =
          ratio >= 0.72
            ? themeColors.squares[4]
            : ratio >= 0.45
              ? themeColors.squares[3]
              : ratio >= 0.2
                ? themeColors.squares[2]
                : themeColors.squares[1];
        const d = delayClass(colIdx * 0.14 + b * 0.06, 2.0, 0.05);
        blocksMarkup.push(
          `    <rect x="${bx}" y="${by}" width="${blockW}" height="${blockH}" rx="3.5" fill="${shade}" class="block-drop ${d}"/>`
        );
      }

      const numY = blocks === 0 ? baseY - 28 : baseY - blocks * pitchY - 10;
      const numDelay = delayClass(colIdx * 0.14 + blocks * 0.06 + 0.1, 2.0, 0.05);

      return `
  <g>
${blocksMarkup.join('\n')}
    <text x="${cx}" y="${numY}" text-anchor="middle" font-size="16" font-weight="700" fill="${themeColors.text}" class="num-pop ${numDelay}">${xmlEscape(val)}</text>
    <text x="${cx}" y="330" text-anchor="middle" font-size="12.5" font-weight="700" fill="${themeColors.secondaryText}">${xmlEscape(m.label)}</text>
  </g>`;
    })
    .join('\n');

  const body = `
  <rect x="32" y="25" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
  <text x="52" y="36" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(heading)}</text>
  ${data.isSample ? renderSampleBadge(598, 20, themeColors) : ''}
  <text x="32" y="60" font-size="12" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(subtitle)}</text>
  <line x1="32" y1="306" x2="598" y2="306" stroke="${themeColors.border}" stroke-width="1.2"/>
${towersSvg}
`;

  const delays = delayClasses(2.0, 0.05);
  const extraCss = `
${delays.css}
    .block-drop {
      animation: dropBlock 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .num-pop {
      animation: popNum 12s ease-out infinite both;
    }
    @keyframes dropBlock {
      0% { opacity: 0; transform: translateY(-34px); }
      5% { opacity: 1; transform: translateY(2px); }
      8% { opacity: 1; transform: translateY(0); }
      82% { opacity: 1; transform: translateY(0); }
      87% { opacity: 0; transform: translateY(10px); }
      100% { opacity: 0; transform: translateY(-34px); }
    }
    @keyframes popNum {
      0% { opacity: 0; transform: translateY(-6px); }
      5% { opacity: 1; transform: translateY(0); }
      82% { opacity: 1; transform: translateY(0); }
      87% { opacity: 0; transform: translateY(0); }
      100% { opacity: 0; transform: translateY(-6px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: 'GitHub Stats',
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 5. LANGUAGES CARD (630 x 360) — 10x10 square grid (1% each) + legend       */
/* -------------------------------------------------------------------------- */
async function renderLanguagesCard({ data, themeColors }) {
  const width = 630;
  const height = 360;
  const heading = 'LANGUAGES';
  const subtitle = '10x10 grid · each square = 1%';
  const slices = computeLanguageGrid(data.languages);
  const sampleText = data.isSample ? 'Sample data' : '';

  const fontCss = await buildFontCss({
    regular: subtitle + slices.map((s) => `${s.name}${s.pct}% sq`).join(''),
    bold: heading + sampleText + slices.map((s) => `${s.name}${s.pct}%`).join(''),
  });

  const palette = [
    themeColors.squares[4],
    themeColors.squares[3],
    themeColors.squares[2],
    themeColors.squares[1],
    mixHex(themeColors.secondaryText, themeColors.squares[0], 0.35),
  ];

  const cellColors = [];
  slices.forEach((slice, idx) => {
    const color = palette[Math.min(idx, palette.length - 1)];
    for (let k = 0; k < slice.pct; k++) {
      cellColors.push(color);
    }
  });
  while (cellColors.length < 100) cellColors.push(themeColors.squares[0]);

  const gridX0 = 32;
  const gridY0 = 86;
  const cellSize = 20;
  const cellPitch = 24;

  const gridRects = [];
  for (let idx = 0; idx < 100; idx++) {
    const r = Math.floor(idx / 10);
    const c = idx % 10;
    const x = gridX0 + c * cellPitch;
    const y = gridY0 + r * cellPitch;
    const d = delayClass(idx * 0.017, 1.8, 0.05);
    gridRects.push(
      `    <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="4" fill="${themeColors.squares[0]}" fill-opacity="0.45"/>`
    );
    gridRects.push(
      `    <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="4" fill="${cellColors[idx]}" class="sq lang-cell ${d}"/>`
    );
  }

  const legendX = 304;
  const legendY0 = 104;
  const legendStep = 44;

  const legendRows = slices
    .map((slice, idx) => {
      const y = legendY0 + idx * legendStep;
      const color = palette[Math.min(idx, palette.length - 1)];
      const d = delayClass(0.2 + idx * 0.22, 1.8, 0.05);
      return `
  <g class="legend-row ${d}">
    <rect x="${legendX}" y="${y - 13}" width="18" height="18" rx="4" fill="${color}"/>
    <text x="${legendX + 28}" y="${y + 1}" font-size="14" font-weight="700" fill="${themeColors.text}">${xmlEscape(truncate(slice.name, 16))}</text>
    <text x="598" y="${y + 1}" text-anchor="end" font-size="14" font-weight="700" fill="${themeColors.text}">${slice.pct}%</text>
    <line x1="${legendX}" y1="${y + 14}" x2="598" y2="${y + 14}" stroke="${themeColors.border}" stroke-width="1"/>
  </g>`;
    })
    .join('\n');

  const body = `
  <rect x="32" y="25" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
  <text x="52" y="36" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(heading)}</text>
  ${data.isSample ? renderSampleBadge(598, 20, themeColors) : ''}
  <text x="32" y="60" font-size="12" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(subtitle)}</text>
  <g>
${gridRects.join('\n')}
  </g>
  <g>
${legendRows}
  </g>
`;

  const delays = delayClasses(1.8, 0.05);
  const extraCss = `
${delays.css}
    .lang-cell {
      animation: popLang 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .legend-row {
      animation: fadeLegend 12s ease-out infinite both;
    }
    @keyframes popLang {
      0% { opacity: 0; transform: scale(0.2); }
      5% { opacity: 1; transform: scale(1.08); }
      8% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.2); }
      100% { opacity: 0; transform: scale(0.2); }
    }
    @keyframes fadeLegend {
      0% { opacity: 0; transform: translateX(8px); }
      6% { opacity: 1; transform: translateX(0); }
      82% { opacity: 1; transform: translateX(0); }
      87% { opacity: 0; transform: translateX(0); }
      100% { opacity: 0; transform: translateX(8px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: 'Languages Breakdown',
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 6. STREAK CARD (1280 x 320) — Full year graph + animated longest streak    */
/* -------------------------------------------------------------------------- */
function countLevel(count, maxCount) {
  if (count <= 0) return 0;
  const ref = Math.max(4, maxCount);
  const ratio = count / ref;
  if (ratio > 0.7) return 4;
  if (ratio > 0.42) return 3;
  if (ratio > 0.18) return 2;
  return 1;
}

async function renderStreakCard({ data, themeColors }) {
  const width = 1280;
  const height = 320;
  const heading = 'CONTRIBUTION STREAK';
  const streaks = computeStreaks(data.contributionCalendar);

  const rangeText =
    streaks.firstDate && streaks.lastDate
      ? `${formatShortDate(streaks.firstDate)} – ${formatShortDate(streaks.lastDate)}`
      : 'Last 12 months';

  const curValue = `${streaks.current.length} ${streaks.current.length === 1 ? 'day' : 'days'}`;
  const curDates =
    streaks.current.length > 0
      ? `${formatShortDate(streaks.current.start)} – ${formatShortDate(streaks.current.end)}`
      : 'No active streak';

  const longValue = `${streaks.longest.length} ${streaks.longest.length === 1 ? 'day' : 'days'}`;
  const longDates =
    streaks.longest.length > 0
      ? `${formatShortDate(streaks.longest.start)} – ${formatShortDate(streaks.longest.end)}`
      : 'No streak yet';

  const totalValue = streaks.totalContributions.toLocaleString('en-US');
  const sampleText = data.isSample ? 'Sample data' : '';

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLabels = ['Mon', 'Wed', 'Fri'];
  const legendWords = 'LessMoreLongest streak';
  const statTitles = 'Total ContributionsCurrent StreakLongest Streak';

  const fontCss = await buildFontCss({
    regular:
      rangeText +
      curDates +
      longDates +
      monthNames.join('') +
      dayLabels.join('') +
      legendWords +
      statTitles,
    bold: heading + sampleText + totalValue + curValue + longValue + statTitles,
  });

  const weeks = (data.contributionCalendar?.weeks || []).slice(-53);
  const graphX0 = 66;
  const graphY0 = 96;
  const sqSize = 12;
  const pitch = 15;

  const monthLabelsSvg = [];
  let prevMonth = -1;
  weeks.forEach((week, wIdx) => {
    const firstDay = week.contributionDays?.[0];
    if (!firstDay?.date) return;
    const m = new Date(`${firstDay.date}T00:00:00Z`).getUTCMonth();
    if (m !== prevMonth) {
      prevMonth = m;
      const mx = graphX0 + wIdx * pitch;
      if (mx <= graphX0 + 51 * pitch) {
        monthLabelsSvg.push(
          `    <text x="${mx}" y="${graphY0 - 12}" font-size="11" font-weight="400" fill="${themeColors.secondaryText}">${monthNames[m]}</text>`
        );
      }
    }
  });

  const dayLabelsSvg = [
    { row: 1, label: 'Mon' },
    { row: 3, label: 'Wed' },
    { row: 5, label: 'Fri' },
  ]
    .map(
      (d) =>
        `    <text x="32" y="${graphY0 + d.row * pitch + 10}" font-size="11" font-weight="400" fill="${themeColors.secondaryText}">${d.label}</text>`
    )
    .join('\n');

  const dayRects = [];
  const streakHighlightRects = [];
  const longestOrdered = [];

  weeks.forEach((week, wIdx) => {
    for (const day of week.contributionDays || []) {
      const dow = new Date(`${day.date}T00:00:00Z`).getUTCDay();
      const x = graphX0 + wIdx * pitch;
      const y = graphY0 + dow * pitch;
      const lvl = countLevel(day.contributionCount || 0, streaks.maxCount);
      const baseDelay = delayClass((wIdx / Math.max(1, weeks.length - 1)) * 1.15, 3.2, 0.05);

      dayRects.push(
        `    <rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="2.5" fill="${themeColors.squares[lvl]}" class="sq cal-day ${baseDelay}"/>`
      );

      if (streaks.longest.dates.has(day.date)) {
        longestOrdered.push({ date: day.date, x, y });
      }
    }
  });

  longestOrdered.sort((a, b) => a.date.localeCompare(b.date));
  const streakStep = Math.min(0.08, 1.35 / Math.max(1, longestOrdered.length));
  longestOrdered.forEach((item, idx) => {
    const d = delayClass(1.45 + idx * streakStep, 3.2, 0.05);
    streakHighlightRects.push(
      `    <rect x="${item.x - 1}" y="${item.y - 1}" width="${sqSize + 2}" height="${sqSize + 2}" rx="3" fill="${themeColors.squares[4]}" stroke="${themeColors.text}" stroke-width="1.4" class="sq streak-lit ${d}"/>`
    );
  });

  const statBlocks = [
    { label: 'Total Contributions', value: totalValue, dates: rangeText, y: 84, color: themeColors.squares[2] },
    { label: 'Current Streak', value: curValue, dates: curDates, y: 162, color: themeColors.squares[3] },
    { label: 'Longest Streak', value: longValue, dates: longDates, y: 240, color: themeColors.squares[4] },
  ];

  const statsSvg = statBlocks
    .map((s, idx) => {
      const d = delayClass(0.35 + idx * 0.25, 3.2, 0.05);
      return `
  <g class="stat-item ${d}">
    <rect x="904" y="${s.y - 10}" width="10" height="10" rx="2.5" fill="${s.color}"/>
    <text x="922" y="${s.y}" font-size="12.5" font-weight="700" fill="${themeColors.secondaryText}">${xmlEscape(s.label)}</text>
    <text x="904" y="${s.y + 27}" font-size="22" font-weight="700" fill="${themeColors.text}">${xmlEscape(s.value)}</text>
    <text x="904" y="${s.y + 46}" font-size="11.5" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(s.dates)}</text>
  </g>`;
    })
    .join('\n');

  const legendSquares = themeColors.squares
    .map(
      (col, idx) =>
        `    <rect x="${104 + idx * 16}" y="246" width="12" height="12" rx="2.5" fill="${col}"/>`
    )
    .join('\n');

  const body = `
  <rect x="32" y="25" width="12" height="12" rx="3" fill="${themeColors.squares[4]}"/>
  <text x="52" y="36" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(heading)}</text>
  ${data.isSample ? renderSampleBadge(1248, 20, themeColors) : ''}
  <text x="${data.isSample ? 1136 : 1248}" y="36" text-anchor="end" font-size="12.5" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(rangeText)}</text>

  <!-- Month & Day labels -->
  <g>
${monthLabelsSvg.join('\n')}
${dayLabelsSvg}
  </g>

  <!-- 53x7 Contribution Graph -->
  <g>
${dayRects.join('\n')}
${streakHighlightRects.join('\n')}
  </g>

  <!-- Legend -->
  <g>
    <text x="66" y="256" font-size="11" font-weight="400" fill="${themeColors.secondaryText}">Less</text>
${legendSquares}
    <text x="190" y="256" font-size="11" font-weight="400" fill="${themeColors.secondaryText}">More</text>
    <rect x="248" y="245" width="14" height="14" rx="3" fill="${themeColors.squares[4]}" stroke="${themeColors.text}" stroke-width="1.4"/>
    <text x="270" y="256" font-size="11" font-weight="400" fill="${themeColors.secondaryText}">Longest streak</text>
  </g>

  <!-- Right Streak Summary -->
  <line x1="880" y1="68" x2="880" y2="290" stroke="${themeColors.border}" stroke-width="1.5"/>
${statsSvg}
`;

  const delays = delayClasses(3.2, 0.05);
  const extraCss = `
${delays.css}
    .cal-day {
      animation: popDay 13s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .streak-lit {
      animation: lightStreak 13s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .stat-item {
      animation: fadeStat 13s ease-out infinite both;
    }
    @keyframes popDay {
      0% { opacity: 0; transform: scale(0.25); }
      4% { opacity: 1; transform: scale(1.06); }
      7% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.25); }
      100% { opacity: 0; transform: scale(0.25); }
    }
    @keyframes lightStreak {
      0% { opacity: 0; transform: scale(0.35); }
      4% { opacity: 1; transform: scale(1.22); }
      7% { opacity: 1; transform: scale(1); }
      80% { opacity: 1; transform: scale(1); }
      85% { opacity: 0; transform: scale(0.35); }
      100% { opacity: 0; transform: scale(0.35); }
    }
    @keyframes fadeStat {
      0% { opacity: 0; transform: translateX(8px); }
      6% { opacity: 1; transform: translateX(0); }
      82% { opacity: 1; transform: translateX(0); }
      87% { opacity: 0; transform: translateX(0); }
      100% { opacity: 0; transform: translateX(8px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: 'Contribution Streak',
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 7. PROJECTS HEADING (1280 x 72) & 4 PROJECT CARDS (630 x 210)              */
/* -------------------------------------------------------------------------- */
async function renderProjectsHeadingCard({ config, themeColors }) {
  const width = 1280;
  const height = 72;
  const heading = 'FEATURED PROJECTS';
  const count = (config.projects || []).slice(0, 4).length;
  const subtitle = `${count} repositories · click any card to open`;

  const fontCss = await buildFontCss({
    regular: subtitle,
    bold: heading,
  });

  const gridSquares = [
    [0, 0, themeColors.squares[4], 0],
    [1, 0, themeColors.squares[3], 1],
    [0, 1, themeColors.squares[2], 1],
    [1, 1, themeColors.squares[1], 2],
  ]
    .map(
      ([c, r, fill, step]) =>
        `  <rect x="${32 + c * 11}" y="${25 + r * 11}" width="9" height="9" rx="2" fill="${fill}" class="sq mini-pop d${step * 3}"/>`
    )
    .join('\n');

  const body = `
${gridSquares}
  <text x="64" y="42" font-size="16" font-weight="700" fill="${themeColors.text}">${xmlEscape(heading)}</text>
  <text x="1244" y="41" text-anchor="end" font-size="13" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(subtitle)}</text>
`;

  const delays = delayClasses(0.8, 0.05);
  const extraCss = `
${delays.css}
    .mini-pop {
      animation: miniPop 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes miniPop {
      0% { opacity: 0; transform: scale(0.2); }
      6% { opacity: 1; transform: scale(1.1); }
      10% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.2); }
      100% { opacity: 0; transform: scale(0.2); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: 'Featured Projects',
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

async function renderProjectCard({ project, index, themeColors }) {
  const width = 630;
  const height = 210;
  const name = truncate(project.name || `project-${index + 1}`, 28);
  const descLines = wrapLines(project.description || '', 54, 2);
  const lang = truncate(project.language || 'Code', 18);
  const tags = (project.tags || []).slice(0, 3).map((t) => truncate(String(t), 16));
  const arrow = '↗';

  const fontCss = await buildFontCss({
    regular: descLines.join('') + tags.join('') + arrow,
    bold: name + lang + tags.join('') + arrow,
  });

  const baseDelay = index * 0.14;
  const d0 = delayClass(baseDelay, 1.8, 0.05);
  const d1 = delayClass(baseDelay + 0.15, 1.8, 0.05);
  const d2 = delayClass(baseDelay + 0.3, 1.8, 0.05);
  const d3 = delayClass(baseDelay + 0.45, 1.8, 0.05);

  const descSvg = descLines
    .map(
      (line, i) =>
        `  <text x="32" y="${88 + i * 24}" font-size="13.5" font-weight="400" fill="${themeColors.secondaryText}" class="proj-el ${d1}">${xmlEscape(line)}</text>`
    )
    .join('\n');

  let tagX = 598;
  const tagsMarkup = [...tags]
    .reverse()
    .map((tag) => {
      const w = Math.max(48, tag.length * 8.2 + 20);
      tagX -= w;
      const chip = `
  <g class="proj-el ${d3}">
    <rect x="${tagX}" y="148" width="${w}" height="26" rx="6" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1"/>
    <text x="${tagX + w / 2}" y="165" text-anchor="middle" font-size="11.5" font-weight="700" fill="${themeColors.secondaryText}">${xmlEscape(tag)}</text>
  </g>`;
      tagX -= 8;
      return chip;
    })
    .reverse()
    .join('\n');

  const langDotColor = project.languageColor || themeColors.squares[4];

  const body = `
  <!-- Corner accent squares -->
  <rect x="32" y="30" width="14" height="14" rx="3.5" fill="${themeColors.squares[4]}" class="sq proj-pop ${d0}"/>
  <rect x="50" y="30" width="14" height="14" rx="3.5" fill="${themeColors.squares[2]}" class="sq proj-pop ${d1}"/>
  <text x="76" y="43" font-size="18" font-weight="700" fill="${themeColors.text}" class="proj-el ${d0}">${xmlEscape(name)}</text>

  <!-- Link badge -->
  <g class="proj-el ${d1}">
    <rect x="570" y="24" width="28" height="28" rx="6" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1"/>
    <text x="584" y="43" text-anchor="middle" font-size="15" font-weight="700" fill="${themeColors.squares[4]}">${arrow}</text>
  </g>

  <!-- Description -->
${descSvg}

  <line x1="32" y1="134" x2="598" y2="134" stroke="${themeColors.border}" stroke-width="1"/>

  <!-- Language square dot + Tags -->
  <g class="proj-el ${d2}">
    <rect x="32" y="155" width="12" height="12" rx="3" fill="${langDotColor}"/>
    <text x="52" y="166" font-size="13" font-weight="700" fill="${themeColors.text}">${xmlEscape(lang)}</text>
  </g>
${tagsMarkup}
`;

  const delays = delayClasses(1.8, 0.05);
  const extraCss = `
${delays.css}
    .proj-pop {
      animation: projPop 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .proj-el {
      animation: projFade 12s ease-out infinite both;
    }
    @keyframes projPop {
      0% { opacity: 0; transform: scale(0.2); }
      5% { opacity: 1; transform: scale(1.1); }
      8% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.2); }
      100% { opacity: 0; transform: scale(0.2); }
    }
    @keyframes projFade {
      0% { opacity: 0; transform: translateY(6px); }
      6% { opacity: 1; transform: translateY(0); }
      82% { opacity: 1; transform: translateY(0); }
      87% { opacity: 0; transform: translateY(0); }
      100% { opacity: 0; transform: translateY(6px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: `${name} — ${lang}`,
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 8. LINK BUTTON CARDS (302 x 96) — 4 buttons with logos                     */
/* -------------------------------------------------------------------------- */
async function renderLinkCard({ link, index, themeColors }) {
  const width = 302;
  const height = 96;
  const name = truncate(link.name || 'Link', 14);
  const sub = truncate(link.label || link.url || '', 26);
  const subSize = sub.length > 21 ? '10.5' : '11.5';
  const arrow = '↗';

  const fontCss = await buildFontCss({
    regular: sub + arrow,
    bold: name + arrow,
  });

  const d0 = delayClass(index * 0.15, 1.5, 0.05);
  const d1 = delayClass(index * 0.15 + 0.15, 1.5, 0.05);
  const iconSvg = renderIcon(link.icon || link.name, {
    x: 32,
    y: 36,
    size: 24,
    color: themeColors.squares[4],
  });

  const body = `
  <g class="sq link-pop ${d0}">
    <rect x="20" y="24" width="48" height="48" rx="10" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1.2"/>
    ${iconSvg}
  </g>
  <g class="link-fade ${d1}">
    <text x="82" y="44" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(name)}</text>
    <text x="82" y="66" font-size="${subSize}" font-weight="400" fill="${themeColors.secondaryText}">${xmlEscape(sub)}</text>
    <rect x="266" y="22" width="16" height="16" rx="4" fill="${themeColors.squares[1]}"/>
    <text x="274" y="34.5" text-anchor="middle" font-size="11" font-weight="700" fill="${themeColors.squares[4]}">${arrow}</text>
  </g>
`;

  const delays = delayClasses(1.5, 0.05);
  const extraCss = `
${delays.css}
    .link-pop {
      animation: linkPop 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .link-fade {
      animation: linkFade 12s ease-out infinite both;
    }
    @keyframes linkPop {
      0% { opacity: 0; transform: scale(0.3); }
      6% { opacity: 1; transform: scale(1.08); }
      10% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.3); }
      100% { opacity: 0; transform: scale(0.3); }
    }
    @keyframes linkFade {
      0% { opacity: 0; transform: translateX(6px); }
      6% { opacity: 1; transform: translateX(0); }
      82% { opacity: 1; transform: translateX(0); }
      87% { opacity: 0; transform: translateX(0); }
      100% { opacity: 0; transform: translateX(6px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: `${name} — ${sub}`,
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* 9. FOOTER CARD (1280 x 110) — git push origin main + bar + up-to-date      */
/* -------------------------------------------------------------------------- */
async function renderFooterCard({ themeColors }) {
  const width = 1280;
  const height = 110;
  const cmd = 'git push origin main';
  const status = 'Everything up-to-date';
  const promptChar = '$';

  const fontCss = await buildFontCss({
    regular: cmd + status,
    bold: promptChar + cmd + status,
  });

  const barCount = 28;
  const barX0 = 336;
  const barY = 47;
  const sq = 16;
  const pitch = 20;

  const barSquares = [];
  for (let i = 0; i < barCount; i++) {
    const x = barX0 + i * pitch;
    const ratio = i / (barCount - 1);
    const fill =
      ratio > 0.72
        ? themeColors.squares[4]
        : ratio > 0.45
          ? themeColors.squares[3]
          : ratio > 0.2
            ? themeColors.squares[2]
            : themeColors.squares[1];
    const d = delayClass(0.25 + i * 0.06, 2.3, 0.05);
    barSquares.push(
      `  <rect x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3.5" fill="${themeColors.squares[0]}" fill-opacity="0.5"/>`
    );
    barSquares.push(
      `  <rect x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3.5" fill="${fill}" class="sq bar-sq ${d}"/>`
    );
  }

  const doneDelay = delayClass(0.25 + barCount * 0.06 + 0.1, 2.3, 0.05);

  const body = `
  <g class="cmd-el">
    <rect x="36" y="45" width="20" height="20" rx="4" fill="${themeColors.squares[0]}" stroke="${themeColors.border}" stroke-width="1"/>
    <text x="46" y="60" text-anchor="middle" font-size="13" font-weight="700" fill="${themeColors.squares[4]}">${promptChar}</text>
    <text x="68" y="60" font-size="15.5" font-weight="700" fill="${themeColors.text}">${xmlEscape(cmd)}</text>
  </g>

  <g>
${barSquares.join('\n')}
  </g>

  <g class="done-el ${doneDelay}">
    <rect x="926" y="47" width="16" height="16" rx="3.5" fill="${themeColors.squares[4]}"/>
    <path d="M930 55l3 3 5-6" fill="none" stroke="${themeColors.card}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="952" y="60" font-size="15" font-weight="700" fill="${themeColors.text}">${xmlEscape(status)}</text>
  </g>
`;

  const delays = delayClasses(2.3, 0.05);
  const extraCss = `
${delays.css}
    .cmd-el {
      animation: fadeCmd 12s ease-out infinite both;
    }
    .bar-sq {
      animation: fillBar 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    .done-el {
      animation: showDone 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes fadeCmd {
      0% { opacity: 0; }
      4% { opacity: 1; }
      82% { opacity: 1; }
      87% { opacity: 0; }
      100% { opacity: 0; }
    }
    @keyframes fillBar {
      0% { opacity: 0; transform: scale(0.2); }
      4% { opacity: 1; transform: scale(1.12); }
      7% { opacity: 1; transform: scale(1); }
      82% { opacity: 1; transform: scale(1); }
      87% { opacity: 0; transform: scale(0.2); }
      100% { opacity: 0; transform: scale(0.2); }
    }
    @keyframes showDone {
      0% { opacity: 0; transform: translateX(8px); }
      5% { opacity: 1; transform: translateX(0); }
      82% { opacity: 1; transform: translateX(0); }
      87% { opacity: 0; transform: translateX(0); }
      100% { opacity: 0; transform: translateX(8px); }
    }
  `;

  return wrapSvg({
    width,
    height,
    title: `${cmd} — ${status}`,
    themeColors,
    fontCss,
    extraCss,
    body,
  });
}

/* -------------------------------------------------------------------------- */
/* README GENERATOR                                                           */
/* -------------------------------------------------------------------------- */
function pictureTag({ baseName, alt, width }) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${baseName}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${baseName}-light.svg"><img src="profile/cards/${baseName}-light.svg" alt="${xmlEscape(alt)}" width="${width}"></picture>`;
}

function buildReadme({ config, projectMeta, linkMeta }) {
  const name = config.headerName || 'NAMAN';
  const projectPair1 = projectMeta
    .slice(0, 2)
    .map(
      (p) =>
        `<a href="${xmlEscape(p.url)}">${pictureTag({ baseName: p.baseName, alt: `${p.name} project card`, width: '49%' })}</a>`
    )
    .join(' ');
  const projectPair2 = projectMeta
    .slice(2, 4)
    .map(
      (p) =>
        `<a href="${xmlEscape(p.url)}">${pictureTag({ baseName: p.baseName, alt: `${p.name} project card`, width: '49%' })}</a>`
    )
    .join(' ');
  const linksBlock =
    linkMeta.length > 0
      ? `\n<p align="center">\n  ${linkMeta
          .map(
            (l) =>
              `<a href="${xmlEscape(l.url)}">${pictureTag({ baseName: l.baseName, alt: `${l.name} link button`, width: '23%' })}</a>`
          )
          .join(' ')}\n</p>\n`
      : '\n';

  return `<p align="center">
  ${pictureTag({ baseName: 'header', alt: `${name} profile header card`, width: '100%' })}
</p>

<p align="center">
  ${pictureTag({ baseName: 'about', alt: 'About me git log graph card', width: '100%' })}
</p>

<p align="center">
  ${pictureTag({ baseName: 'stack', alt: 'Tech stack square tiles card', width: '100%' })}
</p>

<p align="center">
  ${pictureTag({ baseName: 'stats', alt: 'GitHub stats stacked blocks card', width: '49%' })} ${pictureTag({ baseName: 'languages', alt: 'Top languages 10x10 square grid card', width: '49%' })}
</p>

<p align="center">
  ${pictureTag({ baseName: 'streak', alt: 'Contribution calendar and longest streak card', width: '100%' })}
</p>

<p align="center">
  ${pictureTag({ baseName: 'projects-heading', alt: 'Featured projects heading card', width: '100%' })}
</p>

<p align="center">
  ${projectPair1}
</p>

<p align="center">
  ${projectPair2}
</p>
${linksBlock}<p align="center">
  ${pictureTag({ baseName: 'footer', alt: 'git push origin main footer card', width: '100%' })}
</p>
`;
}

/* -------------------------------------------------------------------------- */
/* MAIN                                                                       */
/* -------------------------------------------------------------------------- */
async function main() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const data = await loadGithubData(DATA_PATH, config.username);
  const photoAbsPath = path.resolve(ROOT_DIR, config.photo || 'profile/Naman Favicon.png');
  const avatar = await buildAvatarGrid(photoAbsPath, config.colors);

  await fs.mkdir(CARDS_DIR, { recursive: true });

  const written = [];
  const writeCard = async (fileName, svg) => {
    validateSvg(svg, fileName);
    await fs.writeFile(path.join(CARDS_DIR, fileName), svg, 'utf8');
    written.push(fileName);
  };

  for (const theme of THEMES) {
    const themeColors = config.colors[theme];

    await writeCard(
      `header-${theme}.svg`,
      await renderHeaderCard({ config, avatar, theme, themeColors })
    );
    await writeCard(
      `about-${theme}.svg`,
      await renderAboutCard({ config, themeColors })
    );
    await writeCard(
      `stack-${theme}.svg`,
      await renderStackCard({ config, themeColors })
    );
    await writeCard(
      `stats-${theme}.svg`,
      await renderStatsCard({ config, data, themeColors })
    );
    await writeCard(
      `languages-${theme}.svg`,
      await renderLanguagesCard({ data, themeColors })
    );
    await writeCard(
      `streak-${theme}.svg`,
      await renderStreakCard({ data, themeColors })
    );
    await writeCard(
      `projects-heading-${theme}.svg`,
      await renderProjectsHeadingCard({ config, themeColors })
    );
    await writeCard(
      `footer-${theme}.svg`,
      await renderFooterCard({ themeColors })
    );
  }

  const projects = (config.projects || []).slice(0, 4);
  const projectMeta = [];
  for (let i = 0; i < projects.length; i++) {
    const project = projects[i];
    const baseName = `project-${i + 1}`;
    projectMeta.push({ baseName, name: project.name, url: project.url });
    for (const theme of THEMES) {
      await writeCard(
        `${baseName}-${theme}.svg`,
        await renderProjectCard({ project, index: i, themeColors: config.colors[theme] })
      );
    }
  }

  const links = (config.links || []).slice(0, 4);
  const linkMeta = [];
  for (let i = 0; i < links.length; i++) {
    const link = links[i];
    const slug = String(link.icon || link.name || `link-${i + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const baseName = `link-${slug}`;
    linkMeta.push({ baseName, name: link.name, url: link.url });
    for (const theme of THEMES) {
      await writeCard(
        `${baseName}-${theme}.svg`,
        await renderLinkCard({ link, index: i, themeColors: config.colors[theme] })
      );
    }
  }

  const readme = buildReadme({ config, projectMeta, linkMeta });
  await fs.writeFile(README_PATH, readme, 'utf8');

  const existing = await fs.readdir(CARDS_DIR);
  const keep = new Set(written);
  for (const file of existing) {
    if (file.endsWith('.svg') && !keep.has(file)) {
      await fs.unlink(path.join(CARDS_DIR, file));
    }
  }

  console.log(
    `Rendered ${written.length} validated SVG cards (${data.isSample ? 'sample data' : 'live GitHub data'}) and updated README.md.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
