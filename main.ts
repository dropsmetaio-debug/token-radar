// Launch Radar — entrypoint for make.fun's token-radar-01 bounty.
//
// Reads the sealed snapshot, builds the ranked board with lib/model.ts,
// and writes the board, the dashboard's dataset, the dashboard itself, the
// screenshots and the dossier into the output directory. Node 22, standard
// library only, no network, deterministic: two runs write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, buildComparables, buildDataset, parseSnapshot, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));

function inputPath(argv: string[]): string {
  const flag = argv.indexOf('--input');
  if (flag >= 0 && argv[flag + 1]) return argv[flag + 1];
  if (process.env.MAKEFUN_INPUT) return process.env.MAKEFUN_INPUT;
  return '/input/snapshot.json';
}

function outputDir(): string {
  return process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
}

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

function main(): void {
  const snapshot = parseSnapshot(readFileSync(inputPath(process.argv.slice(2)), 'utf8'));
  const comps = buildComparables(snapshot.protocols);
  const board = buildBoard(snapshot, comps);
  const data = buildDataset(snapshot, comps, board);

  const problems = validateBoard(snapshot, board.rows);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gate: ${problem}`);
    process.exit(1);
  }

  const out = outputDir();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board.rows })}\n`);
  writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`);

  // The dashboard and its screenshots are copied beside the board, then the
  // dossier is built from exactly what was copied, byte for byte as the
  // scorer builds it.
  copyTree(join(ROOT, 'dashboard'), join(out, 'dashboard'));
  copyTree(join(ROOT, 'screenshots'), join(out, 'screenshots'));
  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);

  const dashBytes = ['index.html', 'app.css', 'app.js']
    .map((name) => statSync(join(ROOT, 'dashboard', name)).size)
    .reduce((a, b) => a + b, 0);
  console.log(`board: ${board.rows.length} rows (${snapshot.watchlist.length} watchlist + ${board.early_size} early), gate checks pass`);
  console.log(`dashboard source: ${dashBytes} bytes; dossier: ${dossier.length} bytes`);
  if (!existsSync(join(out, 'board.json'))) throw new Error('board.json was not written');
}

main();
