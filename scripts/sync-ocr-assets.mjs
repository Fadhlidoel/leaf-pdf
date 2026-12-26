import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = process.cwd();
const outBase = path.join(rootDir, 'public', 'ocr');
const outCore = path.join(outBase, 'core');
const outTessdata = path.join(outBase, 'tessdata');

const TRAINEDDATA_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@tesseract.js-data/{lang}/4.0.0_best_int/{lang}.traineddata.gz';
const LANGUAGES = ['eng', 'ind'];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyTesseractWorker() {
  const tesseractPkg = path.dirname(require.resolve('tesseract.js/package.json'));
  const workerSrc = path.join(tesseractPkg, 'dist', 'worker.min.js');
  const workerDest = path.join(outBase, 'worker.min.js');
  fs.copyFileSync(workerSrc, workerDest);
  console.log(`[ocr] Copied worker -> ${path.relative(rootDir, workerDest)}`);
}

function copyTesseractCore() {
  const tesseractPkg = path.dirname(require.resolve('tesseract.js/package.json'));
  const tesseractRequire = createRequire(path.join(tesseractPkg, 'package.json'));
  const corePkg = path.dirname(tesseractRequire.resolve('tesseract.js-core/package.json'));
  const entries = fs.readdirSync(corePkg);
  let count = 0;

  for (const entry of entries) {
    if (entry.startsWith('tesseract-core') && (entry.endsWith('.js') || entry.endsWith('.wasm'))) {
      fs.copyFileSync(path.join(corePkg, entry), path.join(outCore, entry));
      count += 1;
    }
  }
  console.log(`[ocr] Copied ${count} core files -> ${path.relative(rootDir, outCore)}`);
}

async function downloadTrainedData(lang) {
  const dest = path.join(outTessdata, `${lang}.traineddata.gz`);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 100_000) {
    console.log(`[ocr] Already present: ${path.relative(rootDir, dest)}`);
    return;
  }

  const url = TRAINEDDATA_BASE_URL.replaceAll('{lang}', lang);
  console.log(`[ocr] Downloading ${lang}.traineddata.gz...`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  fs.writeFileSync(dest, Buffer.from(arrayBuffer));
  const mb = (arrayBuffer.byteLength / (1024 * 1024)).toFixed(2);
  console.log(`[ocr] Saved ${path.relative(rootDir, dest)} (${mb} MB)`);
}

async function main() {
  ensureDir(outBase);
  ensureDir(outCore);
  ensureDir(outTessdata);

  copyTesseractWorker();
  copyTesseractCore();

  const skipDownload = process.argv.includes('--skip-traineddata');
  if (!skipDownload) {
    for (const lang of LANGUAGES) {
      await downloadTrainedData(lang);
    }
  }
  console.log('[ocr] Offline OCR assets ready.');
}

main().catch((err) => {
  console.error('[ocr] Failed to sync offline OCR assets:', err);
  process.exitCode = 1;
});
