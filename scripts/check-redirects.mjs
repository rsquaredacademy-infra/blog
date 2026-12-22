import { rules, head, live } from './pages-lib.mjs';
import { readFile, writeFile } from 'node:fs/promises';

const local = process.env.PAGES_LOCAL_URL || 'http://localhost:4183';
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && ['--capture', '--before'].includes(args[0]))) throw new Error('Usage: node scripts/check-redirects.mjs [--capture baseline.json | --before baseline.json]');
const baseline = args[0] === '--before' ? JSON.parse(await readFile(args[1], 'utf8')) : {};
const sources = [...await rules('_redirects'), ...await rules('static/_redirects')];
let failures = 0;
console.log('| Source | Old URL | Live status | Live target | Pages status | Pages target | Result |');
console.log('|---|---|---:|---|---:|---|---|');
const cache = new Map();
function canonical(location, origin) {
  if (!location) return '';
  const url = new URL(location, origin);
  // Same-site absolute and relative Locations have identical browser behavior.
  return url.origin === new URL(origin).origin ? url.pathname + url.search + url.hash : url.href;
}
const rows = [];
for (const rule of sources) {
  // An exact request for every line, plus a second concrete request for wildcards.
  const probes = rule.from.includes('*') ? ['cf-pages-probe', 'cf-pages-probe/nested'] : [''];
  for (const probe of probes) {
    const old = rule.from.replace('*', probe).replace(/:[A-Za-z]\w*/g, 'cf-pages-probe');
    rows.push({ rule, old });
    if (rule.source === '_redirects' && !/\*|:[A-Za-z]/.test(rule.from) && old !== '/') {
      rows.push({ rule, old: old.endsWith('/') ? old.slice(0, -1) : old + '/' });
    }
  }
}
const urls = [...new Set(rows.map(row => row.old))];
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < urls.length) {
    const old = urls[next++];
    try {
      const before = args[0] === '--before' ? baseline[old] : await head(new URL(old, live).href);
      if (!before) throw new Error(`Missing baseline: ${old}`);
      baseline[old] = before;
      const after = args[0] === '--capture' ? before : await head(new URL(old, local).href);
      cache.set(old, { before, after });
    } catch (error) {
      cache.set(old, { error });
    }
  }
}));
for (const { rule, old } of rows) {
    try {
      const { before, after, error } = cache.get(old);
      if (error) throw error;
      const expected = canonical(before.location, live);
      const actual = canonical(after.location, local);
      const ok = before.status === after.status && expected === actual;
      if (!ok) failures++;
      console.log(`| ${rule.source}:${rule.line} | ${old} | ${before.status} | ${expected || '—'} | ${after.status} | ${actual || '—'} | ${ok ? 'PASS' : 'FAIL'} |`);
    } catch (error) {
      failures++;
      console.log(`| ${rule.source}:${rule.line} | ${old} | ERROR | ${error.message.replaceAll('|', '\\|').replaceAll('\n', ' ')} | — | — | FAIL |`);
    }
}
if (args[0] === '--capture') {
  await writeFile(args[1], JSON.stringify(baseline, null, 2) + '\n');
  console.log(`\nLive baseline saved to ${args[1]}; Pages comparison not run in capture mode.`);
}
console.log(`\n${sources.length} source rules; ${cache.size} distinct URLs; ${failures} differences/errors.`);
process.exitCode = failures ? 1 : 0;
