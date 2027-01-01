import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/home/mobydural/ai-lowpoly-studio/node_modules/puppeteer');

const DIST_DIR = '/home/mobydural/iglesia-fatima-lancha-genil-3d/dist';
const OUT_DIR = '/home/mobydural/iglesia-fatima-lancha-genil-3d/inspection';
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  let reqPath = (req.url || '/').split('?')[0];
  if (reqPath === '/') reqPath = '/index.html';
  const fullPath = path.join(DIST_DIR, reqPath);
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/`;

const consoleErrors = [];
const browser = await puppeteer.launch({
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--window-size=1280,720',
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__FATIMA_APP__), { timeout: 25000 });

  await page.evaluate(() => {
    window.__FATIMA_APP__.setQuality('balanced');
    window.__FATIMA_APP__.setTime(16.4);
    window.__FATIMA_APP__.setWeather('clear');
    window.__FATIMA_APP__.renderDeterministicFrame(1.0);
  });

  const info = await page.evaluate(() => window.__FATIMA_APP__.getRenderInfo());
  console.log('Render info:', info);

  const shots = [
    {
      file: '01_general_hud.png',
      cinema: false,
      time: 16.4,
      weather: 'clear',
      pos: [-24.0, 14.5, 48.0],
      target: [6.5, 7.8, 3.5],
    },
    {
      file: '02_portada_arcos_azulejo.png',
      cinema: true,
      time: 15.2,
      weather: 'clear',
      pos: [3.4, 5.2, 29.8],
      target: [2.2, 4.6, 15.0],
    },
    {
      file: '03_ermita_rosetones_wiki.png',
      cinema: true,
      time: 16.6,
      weather: 'clear',
      pos: [-61.5, 4.2, 13.0],
      target: [-10.0, 7.6, -5.5],
    },
    {
      file: '04_torre_campanario_abanico.png',
      cinema: true,
      time: 16.2,
      weather: 'clear',
      pos: [52.0, 17.5, 29.0],
      target: [15.5, 10.5, 1.5],
    },
    {
      file: '05_noche_monumental.png',
      cinema: true,
      time: 22.5,
      weather: 'clear',
      pos: [-24.0, 14.0, 47.0],
      target: [6.5, 8.2, 3.0],
    },
    {
      file: '06_vista_aerea_pnoa.png',
      cinema: true,
      time: 15.8,
      weather: 'clear',
      pos: [-40.0, 58.0, 62.0],
      target: [4.0, 4.0, 2.0],
    },
  ];

  for (const s of shots) {
    await page.evaluate((shot) => {
      const app = window.__FATIMA_APP__;
      app.setCinemaMode(shot.cinema);
      app.setTime(shot.time);
      app.setWeather(shot.weather);
      app.setCameraInstant(shot.pos, shot.target);
      app.renderDeterministicFrame(2.5, 0.0);
    }, s);
    await new Promise((r) => setTimeout(r, 150));
    const outPath = path.join(OUT_DIR, s.file);
    await page.screenshot({ path: outPath, type: 'png' });
    console.log('Captured:', outPath);
  }

  console.log('Console errors:', consoleErrors.length);
  if (consoleErrors.length) console.log(consoleErrors.join('\n'));
} finally {
  await browser.close();
  server.close();
}
