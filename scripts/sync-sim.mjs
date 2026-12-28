// Copies the game models in sim/ into the edge functions that use them (a Supabase function can only bundle files in its own folder).
//   node scripts/sync-sim.mjs           copy sim/ over every copy that differs
//   node scripts/sync-sim.mjs --check   change nothing; list the copies that differ and exit 1 if there are any
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = ['mlb.js', 'nba.js', 'nbaprep.js', 'nfl.js', 'nflprep.js', 'nhl.js', 'nhlprep.js', 'soccer.js', 'sports.js'];

// function folder -> the sim/ files it holds a copy of
const COPIES = {
  'game-sim': MODELS,
  sgp: [...MODELS, 'watch.js'],
  // nba-sim is left out on purpose: its nba.js and nbaprep.js are older versions that its index.ts still depends on. The current
  // sgpPrice() can return { error } when picks can hardly ever win together, and simBot() in nba-sim/index.ts only skips a missing
  // quote (`if (!q) continue`), so it would try to save a quote with no price. Once that line reads `if (!q?.price) continue`, as
  // in game-sim, add: 'nba-sim': ['nba.js', 'nbaprep.js'],
};

const args = process.argv.slice(2), check = args.includes('--check');
if (args.some(a => a !== '--check')) {
  console.error('Usage: node scripts/sync-sim.mjs [--check]');
  process.exit(2);
}

const read = path => { try { return readFileSync(path); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const differ = [];
let total = 0;
for (const [fn, files] of Object.entries(COPIES)) for (const file of files) {
  total++;
  const source = readFileSync(join(ROOT, 'sim', file)), rel = `supabase/functions/${fn}/${file}`, copy = read(join(ROOT, rel));
  if (copy?.equals(source)) continue;
  differ.push(`${rel} ${copy ? 'differs from' : 'is missing; copy of'} sim/${file}`);
  if (!check) writeFileSync(join(ROOT, rel), source);
}

if (!differ.length) console.log(`All ${total} copies match sim/.`);
else if (check) {
  console.error(`${differ.length} of ${total} copies don't match sim/:\n${differ.map(d => '  ' + d).join('\n')}\nEdit the file in sim/, then run: node scripts/sync-sim.mjs`);
  process.exit(1);
} else console.log(`Updated ${differ.length} of ${total} copies:\n${differ.map(d => '  ' + d).join('\n')}`);
