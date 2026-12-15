import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const README_PATH = path.join(ROOT_DIR, 'README.md');
const CARDS_DIR = path.join(__dirname, 'cards');

const DEFAULT_PORT = Number(process.env.PORT || 4173);

function buildThemeReadmeHtml(readmeRaw, theme) {
  return readmeRaw.replace(/<picture>[\s\S]*?<\/picture>/g, (block) => {
    const srcMatch = block.match(/src="(profile\/cards\/[^"]+)"/);
    const altMatch = block.match(/alt="([^"]*)"/);
    const widthMatch = block.match(/width="([^"]*)"/);
    const baseSrc = srcMatch ? srcMatch[1] : '';
    const themedSrc = baseSrc.replace(/-(light|dark)\.svg$/, `-${theme}.svg`);
    const alt = altMatch ? altMatch[1] : '';
    const width = widthMatch ? widthMatch[1] : '100%';
    return `<img src="/${themedSrc}" alt="${alt}" style="width: ${width}; height: auto; vertical-align: middle;">`;
  });
}

async function buildPreviewHtml() {
  const readmeRaw = await fs.readFile(README_PATH, 'utf8');
  const cardFiles = (await fs.readdir(CARDS_DIR)).filter((f) => f.endsWith('.svg'));

  const lightHtml = buildThemeReadmeHtml(readmeRaw, 'light');
  const darkHtml = buildThemeReadmeHtml(readmeRaw, 'dark');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Namansaini2531 — GitHub Profile README Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #f3f4f6;
      color: #1f2328;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 24px;
      background: #ffffff;
      border-bottom: 1px solid #d0d7de;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
    }
    .badge {
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: #dafbe1;
      color: #116329;
      border: 1px solid #aceebb;
    }
    .controls {
      display: flex;
      gap: 8px;
    }
    button {
      cursor: pointer;
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid #d0d7de;
      background: #f6f8fa;
      color: #1f2328;
      font-size: 13px;
      font-weight: 500;
    }
    button.active {
      background: #1f2328;
      color: #ffffff;
      border-color: #1f2328;
    }
    main {
      padding: 28px 20px 48px;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 28px;
    }
    .readme-shell {
      width: 100%;
      max-width: 896px;
      border-radius: 8px;
      padding: 24px 32px;
    }
    .readme-shell.light {
      background: #ffffff;
      border: 1px solid #d0d7de;
      color: #1f2328;
    }
    .readme-shell.dark {
      background: #0d1117;
      border: 1px solid #30363d;
      color: #e6edf3;
    }
    .shell-label {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 16px;
      opacity: 0.7;
    }
    .readme-shell p {
      margin: 0 0 12px;
      text-align: center;
    }
    .readme-shell p:last-child {
      margin-bottom: 0;
    }
    .readme-shell a {
      text-decoration: none;
    }
    .hidden { display: none; }
  </style>
</head>
<body>
  <header>
    <div style="display:flex;align-items:center;gap:12px;">
      <span class="title">Namansaini2531 / README.md Preview (896px GitHub width)</span>
      <span class="badge">${cardFiles.length} SVG cards loaded</span>
    </div>
    <div class="controls">
      <button id="btn-both" class="active" onclick="setMode('both')">Light + Dark</button>
      <button id="btn-light" onclick="setMode('light')">Light Only</button>
      <button id="btn-dark" onclick="setMode('dark')">Dark Only</button>
    </div>
  </header>
  <main>
    <section id="panel-light" class="readme-shell light">
      <div class="shell-label">Light Mode (prefers-color-scheme: light)</div>
      ${lightHtml}
    </section>
    <section id="panel-dark" class="readme-shell dark">
      <div class="shell-label">Dark Mode (prefers-color-scheme: dark)</div>
      ${darkHtml}
    </section>
  </main>
  <script>
    function setMode(mode) {
      document.getElementById('panel-light').classList.toggle('hidden', mode === 'dark');
      document.getElementById('panel-dark').classList.toggle('hidden', mode === 'light');
      document.getElementById('btn-both').classList.toggle('active', mode === 'both');
      document.getElementById('btn-light').classList.toggle('active', mode === 'light');
      document.getElementById('btn-dark').classList.toggle('active', mode === 'dark');
    }
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  try {
    if (urlPath === '/' || urlPath === '/index.html') {
      const html = await buildPreviewHtml();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    if (urlPath.startsWith('/profile/cards/') && urlPath.endsWith('.svg')) {
      const safeName = path.basename(urlPath);
      const filePath = path.join(CARDS_DIR, safeName);
      const svg = await fs.readFile(filePath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(svg);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String(err));
  }
});

function listenWithFallback(port) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < DEFAULT_PORT + 10) {
      listenWithFallback(port + 1);
    } else {
      console.error(err);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Preview server running at http://localhost:${port}`);
  });
}

listenWithFallback(DEFAULT_PORT);
