import sharp from 'sharp';

/**
 * Generates a 7-shade accent ramp ordered from brightest (index 0, highlights/skin)
 * to darkest (index 6, hair/pupils/outlines) for the given theme.
 */
function buildSevenShades(theme, themeColors) {
  const [, s1, s2, s3, s4] = themeColors.squares;
  if (theme === 'light') {
    // Light mode: pale pink highlights -> deep crimson shadows
    return [
      mixHex(themeColors.card, s1, 0.55),
      s1,
      mixHex(s1, s2, 0.5),
      s2,
      s3,
      s4,
      mixHex(s4, themeColors.text, 0.45),
    ];
  }
  // Dark mode: flipped relative to empty->full so highlights stay bright and shadows stay dark
  return [
    mixHex('#FFFFFF', s4, 0.6),
    s4,
    mixHex(s4, s3, 0.5),
    s3,
    s2,
    s1,
    mixHex(s1, themeColors.card, 0.45),
  ];
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r, g, b) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function mixHex(hexA, hexB, t) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/**
 * Crops the photo to the face region and quantizes it into a 40x40 grid.
 * Returns { size: 40, cells: Array<{ x, y, shadeIndex }>, lightShades, darkShades }.
 * shadeIndex === 0 means plain background (empty square); 1..7 map to the 7 accent shades.
 */
export async function buildAvatarGrid(photoPath, colors) {
  const size = 40;
  const image = sharp(photoPath);
  const meta = await image.metadata();
  const w = meta.width || 1080;
  const h = meta.height || 1080;

  const base = Math.min(w, h);
  const cropSize = Math.round(base * 0.88);
  const left = Math.max(0, Math.round((w - cropSize) / 2));
  const top = Math.max(0, Math.round((h - cropSize) * 0.16));

  const { data } = await image
    .extract({ left, top, width: cropSize, height: cropSize })
    .resize(size, size, { kernel: sharp.kernel.lanczos3 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const idx = (x, y) => (y * size + x) * 4;
  const bgSamples = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x > 3 && x < size - 4 && y > 3 && y < size - 4) continue;
      const i = idx(x, y);
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a >= 180) {
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (sat < 26 && lum > 50 && lum < 145) {
          bgSamples.push([r, g, b]);
        }
      }
    }
  }

  let bgR = 92;
  let bgG = 90;
  let bgB = 85;
  if (bgSamples.length > 0) {
    bgR = bgSamples.reduce((s, p) => s + p[0], 0) / bgSamples.length;
    bgG = bgSamples.reduce((s, p) => s + p[1], 0) / bgSamples.length;
    bgB = bgSamples.reduce((s, p) => s + p[2], 0) / bgSamples.length;
  }

  // Flood-fill plain background from outer transparent/edge pixels
  const isBg = new Uint8Array(size * size);
  const queue = [];

  const canBePlainBg = (x, y) => {
    const i = idx(x, y);
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 140) return true;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return sat < 28 && dist < 44 && lum > 50 && lum < 140;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      const onEdge = x === 0 || x === size - 1 || y === 0 || y === size - 1;
      const transparent = data[idx(x, y) + 3] < 140;
      if ((onEdge || transparent) && canBePlainBg(x, y)) {
        isBg[p] = 1;
        queue.push([x, y]);
      }
    }
  }

  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < queue.length) {
    const [cx, cy] = queue[head++];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const np = ny * size + nx;
      if (isBg[np]) continue;
      if (canBePlainBg(nx, ny)) {
        isBg[np] = 1;
        queue.push([nx, ny]);
      }
    }
  }

  const lums = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      if (isBg[p]) continue;
      const i = idx(x, y);
      const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      lums.push(lum);
    }
  }

  lums.sort((a, b) => a - b);
  const minLum = lums.length ? lums[Math.floor(lums.length * 0.03)] : 0.05;
  const maxLum = lums.length ? lums[Math.floor(lums.length * 0.97)] : 0.92;
  const span = Math.max(0.15, maxLum - minLum);

  const cells = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      if (isBg[p]) {
        cells.push({ x, y, shadeIndex: 0 });
        continue;
      }
      const i = idx(x, y);
      const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      const norm = Math.max(0, Math.min(1, (lum - minLum) / span));
      // 1 = brightest highlight, 7 = darkest shadow
      const shadeIndex = 7 - Math.min(6, Math.floor(norm * 7));
      cells.push({ x, y, shadeIndex });
    }
  }

  return {
    size,
    cells,
    shades: {
      light: buildSevenShades('light', colors.light),
      dark: buildSevenShades('dark', colors.dark),
    },
  };
}
