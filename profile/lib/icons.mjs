import * as simpleIcons from 'simple-icons';

const ALIASES = {
  js: 'javascript',
  ts: 'typescript',
  node: 'nodedotjs',
  nodejs: 'nodedotjs',
  'node.js': 'nodedotjs',
  nextjs: 'nextdotjs',
  'next.js': 'nextdotjs',
  css3: 'css',
  tailwind: 'tailwindcss',
  tailwindcss: 'tailwindcss',
  'c++': 'cplusplus',
  cpp: 'cplusplus',
  postgres: 'postgresql',
  mongo: 'mongodb',
  email: 'mail',
};

const LINE_ICONS = {
  linkedin: (color) => `
    <rect x="2.5" y="2.5" width="19" height="19" rx="3.5" fill="none" stroke="${color}" stroke-width="1.9"/>
    <path d="M7.5 10.5v6M7.5 7.5v.01M11.5 16.5v-6m0 2c0-1.4 1.1-2.3 2.4-2.3s2.1.9 2.1 2.4v3.9" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  mail: (color) => `
    <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" fill="none" stroke="${color}" stroke-width="1.9"/>
    <path d="M3.5 6l8.5 6.5L20.5 6" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  fallback: (color) => `
    <rect x="3" y="3" width="18" height="18" rx="3.5" fill="none" stroke="${color}" stroke-width="1.8"/>
    <path d="M9.5 9L6.5 12l3 3M14.5 9l3 3-3 3M12.7 8.5l-1.4 7" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  `,
};

function findSimpleIcon(nameOrSlug) {
  const raw = String(nameOrSlug || '').trim().toLowerCase();
  const normalized = ALIASES[raw] || raw.replace(/[^a-z0-9]/g, '');
  if (!normalized) return null;
  const exportName = `si${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
  return simpleIcons[exportName] || null;
}

/**
 * Returns SVG elements positioned inside a 24x24 viewBox, scaled into (x, y, size).
 */
export function renderIcon(iconKey, { x, y, size, color }) {
  const raw = String(iconKey || '').trim().toLowerCase();
  const normalized = ALIASES[raw] || raw;
  if (LINE_ICONS[normalized]) {
    const scale = size / 24;
    return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})">${LINE_ICONS[normalized](color)}</g>`;
  }

  const icon = findSimpleIcon(raw);
  if (icon && icon.path) {
    const scale = size / 24;
    return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="${color}"/></g>`;
  }

  const scale = size / 24;
  return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})">${LINE_ICONS.fallback(color)}</g>`;
}
