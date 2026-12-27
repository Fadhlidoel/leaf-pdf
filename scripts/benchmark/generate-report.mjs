import fs from 'node:fs';
import path from 'node:path';

const rawPath = process.argv[2];
if (!rawPath || !fs.existsSync(rawPath)) {
  console.error('Usage: node scripts/benchmark/generate-report.mjs <path-to-raw.json>');
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(rawPath, 'utf8').replace(/^\uFEFF/, ''));
const outDir = path.dirname(rawPath);

function asArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function median(values) {
  const nums = values.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : Number(((nums[mid - 1] + nums[mid]) / 2).toFixed(2));
}

function fmt(val, unit = '') {
  if (val === null || val === undefined) return 'N/A';
  return `${val}${unit ? ' ' + unit : ''}`;
}

function deltaLabel(leafVal, gearVal, lowerIsBetter = true) {
  if (leafVal === null || gearVal === null || gearVal === 0) return 'N/A';
  const pct = ((leafVal - gearVal) / gearVal) * 100;
  const absPct = Math.abs(pct).toFixed(1);
  if (Math.abs(pct) < 2) return `~Setara (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`;
  const leafWins = lowerIsBetter ? leafVal < gearVal : leafVal > gearVal;
  return leafWins
    ? `**LeafPDF lebih baik ${absPct}%**`
    : `PDFgear lebih baik ${absPct}%`;
}

const leafLaunch = asArray(data.runs.leafpdf.launchIdle);
const gearLaunch = asArray(data.runs.pdfgear.launchIdle);
const leafDocs = asArray(data.runs.leafpdf.openDocs);
const gearDocs = asArray(data.runs.pdfgear.openDocs);

const rows = [];
function addRow(category, metric, leafVal, gearVal, unit, lowerIsBetter = true) {
  rows.push({
    category,
    metric,
    leaf: leafVal,
    pdfgear: gearVal,
    unit,
    verdict: deltaLabel(leafVal, gearVal, lowerIsBetter),
  });
}

// Storage
addRow('Storage', 'Ukuran Folder / Distribusi', data.storage.leafpdf.installDirMB, data.storage.pdfgear.installDirMB, 'MB');
addRow('Storage', 'Ukuran Executable Utama', data.storage.leafpdf.executableMB, data.storage.pdfgear.executableMB, 'MB');

// Launch & Idle
addRow('Startup', 'Cold Start (Time to Window)', leafLaunch[0]?.timeToWindowMs ?? null, gearLaunch[0]?.timeToWindowMs ?? null, 'ms');
const leafWarm = leafLaunch.length > 1 ? leafLaunch.slice(1) : leafLaunch;
const gearWarm = gearLaunch.length > 1 ? gearLaunch.slice(1) : gearLaunch;
addRow('Startup', 'Warm Start Median (Time to Window)', median(leafWarm.map((r) => r.timeToWindowMs)), median(gearWarm.map((r) => r.timeToWindowMs)), 'ms');
addRow('Idle Efficiency', 'RAM Idle (Working Set, Full Tree)', median(leafLaunch.map((r) => r.idleWorkingSetMB)), median(gearLaunch.map((r) => r.idleWorkingSetMB)), 'MB');
addRow('Idle Efficiency', 'RAM Idle (Private Bytes, Full Tree)', median(leafLaunch.map((r) => r.idlePrivateMB)), median(gearLaunch.map((r) => r.idlePrivateMB)), 'MB');
addRow('Idle Efficiency', 'CPU Idle Rata-rata', median(leafLaunch.map((r) => r.idleCpuPct)), median(gearLaunch.map((r) => r.idleCpuPct)), '%');
addRow('Idle Efficiency', 'Jumlah Proses Aktif (Tree)', median(leafLaunch.map((r) => r.processCount)), median(gearLaunch.map((r) => r.processCount)), 'procs');

// Document Open
for (const sample of asArray(data.samples)) {
  const l = leafDocs.filter((d) => d.docId === sample.id);
  const g = gearDocs.filter((d) => d.docId === sample.id);
  if (l.length === 0 && g.length === 0) continue;

  const cat = `Open ${sample.label}`;
  addRow(cat, 'Time to Window', median(l.map((r) => r.timeToWindowMs)), median(g.map((r) => r.timeToWindowMs)), 'ms');
  addRow(cat, 'Time to CPU Settle (Render Ready)', median(l.map((r) => r.timeToCpuSettleMs)), median(g.map((r) => r.timeToCpuSettleMs)), 'ms');
  addRow(cat, 'RAM Setelah Muat (Working Set)', median(l.map((r) => r.loadedWorkingSetMB)), median(g.map((r) => r.loadedWorkingSetMB)), 'MB');
  addRow(cat, 'RAM Setelah Muat (Private Bytes)', median(l.map((r) => r.loadedPrivateMB)), median(g.map((r) => r.loadedPrivateMB)), 'MB');
  addRow(cat, 'Peak RAM Saat Muat (Working Set)', median(l.map((r) => r.peakWorkingSetMB)), median(g.map((r) => r.peakWorkingSetMB)), 'MB');
  addRow(cat, 'Total CPU Time Saat Muat', median(l.map((r) => r.loadCpuSeconds)), median(g.map((r) => r.loadCpuSeconds)), 's');

  const lScroll = l.map((r) => r.scroll).filter(Boolean);
  const gScroll = g.map((r) => r.scroll).filter(Boolean);
  if (lScroll.length > 0 || gScroll.length > 0) {
    addRow('Scroll Stress (Heavy)', 'Peak RAM Saat Scroll (Working Set)', median(lScroll.map((r) => r.peakWorkingSetMB)), median(gScroll.map((r) => r.peakWorkingSetMB)), 'MB');
    addRow('Scroll Stress (Heavy)', 'Peak RAM Saat Scroll (Private Bytes)', median(lScroll.map((r) => r.peakPrivateMB)), median(gScroll.map((r) => r.peakPrivateMB)), 'MB');
    addRow('Scroll Stress (Heavy)', 'CPU Time Selama Scroll', median(lScroll.map((r) => r.cpuSeconds)), median(gScroll.map((r) => r.cpuSeconds)), 's');
    addRow('Scroll Stress (Heavy)', 'Rata-rata CPU Selama Scroll', median(lScroll.map((r) => r.avgCpuPct)), median(gScroll.map((r) => r.avgCpuPct)), '%');
  }

  const lClose = l.map((r) => r.afterClose).filter(Boolean);
  const gClose = g.map((r) => r.afterClose).filter(Boolean);
  if (lClose.length > 0 || gClose.length > 0) {
    addRow('Memory Recovery', 'RAM Setelah Tutup Tab (Working Set)', median(lClose.map((r) => r.workingSetMB)), median(gClose.map((r) => r.workingSetMB)), 'MB');
    addRow('Memory Recovery', 'RAM Setelah Tutup Tab (Private Bytes)', median(lClose.map((r) => r.privateBytesMB)), median(gClose.map((r) => r.privateBytesMB)), 'MB');
  }
}

// Write CSV
const csvLines = ['Category,Metric,LeafPDF,PDFgear,Unit,Verdict'];
for (const r of rows) {
  csvLines.push(
    [r.category, r.metric, r.leaf ?? '', r.pdfgear ?? '', r.unit, r.verdict.replaceAll('**', '')]
      .map((cell) => `"${String(cell).replaceAll('"', '""')}"`)
      .join(','),
  );
}
fs.writeFileSync(path.join(outDir, 'summary.csv'), csvLines.join('\n') + '\n', 'utf8');

// Write Markdown report
const md = [
  '# Laporan Benchmark Head-to-Head: LeafPDF vs PDFgear 3.0.2',
  '',
  '## Lingkungan Pengujian',
  `- **Waktu (UTC)**: ${data.metadata.timestampUtc}`,
  `- **CPU**: ${data.metadata.cpu} (${data.metadata.logicalCores} logical cores)`,
  `- **RAM**: ${data.metadata.totalRamGB} GB`,
  `- **OS**: ${data.metadata.os}`,
  `- **Iterasi per skenario**: ${data.metadata.iterations}${data.metadata.dryRun ? ' (Dry Run)' : ''}`,
  '- **Metodologi Memori**: Total seluruh *process tree* (termasuk seluruh child `msedgewebview2.exe` milik LeafPDF dan helper process milik PDFgear).',
  '',
  '## Ringkasan Perbandingan (Median)',
  '',
  '| Kategori | Metrik | LeafPDF | PDFgear 3.0.2 | Hasil |',
  '| :--- | :--- | :---: | :---: | :--- |',
  ...rows.map(
    (r) => `| ${r.category} | ${r.metric} | ${fmt(r.leaf, r.unit)} | ${fmt(r.pdfgear, r.unit)} | ${r.verdict} |`,
  ),
  '',
  '## Catatan Teknis',
  `- **LeafPDF** memakai arsitektur Tauri v2 (single binary ${data.storage.leafpdf.executableMB} MB + runtime WebView2 bawaan Windows + PDF.js).`,
  `- **PDFgear 3.0.2** memakai instalasi desktop Windows sebesar ${data.storage.pdfgear.installDirMB} MB (${data.storage.pdfgear.executableMB} MB executable utama).`,
  `- Data mentah tersimpan di \`raw.json\` dan rekap tabel di \`summary.csv\`.`,
  '',
];

const reportPath = path.join(outDir, 'report.md');
fs.writeFileSync(reportPath, md.join('\n'), 'utf8');
console.log(`Generated report: ${reportPath}`);
console.log(`Generated CSV:    ${path.join(outDir, 'summary.csv')}`);
