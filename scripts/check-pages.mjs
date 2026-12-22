import { readFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { root, live, limit, files, head, run, curl, trackedLargeFiles } from './pages-lib.mjs';

const output = path.join(root, 'dist-pages');
const local = process.env.PAGES_LOCAL_URL || 'http://localhost:4183';
const temporary = await mkdtemp(path.join(os.tmpdir(), 'cf-pages-check-'));
let failures = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failures++;
}
async function get(url, name, follow = false) {
  const destination = path.join(temporary, name);
  const { stdout } = await run(curl, ['-sS', ...(follow ? ['-L'] : []), '--max-time', '300', '-o', destination, '-w', '%{http_code}\t%{size_download}\t%{content_type}', url]);
  const [status, bytes, contentType] = stdout.trim().split('\t');
  return { status: Number(status), bytes: Number(bytes), contentType, body: await readFile(destination) };
}
try {
  const sitemap = await get(live + '/sitemap.xml', 'sitemap.xml');
  check(sitemap.status === 200, `Live sitemap HTTP ${sitemap.status}`);
  const urls = [...sitemap.body.toString().matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  const inventory = await files(output);
  const names = new Set(inventory.map(file => '/' + path.relative(output, file.path).split(path.sep).join('/')));
  const missing = urls.filter(url => {
    const pathname = decodeURIComponent(new URL(url).pathname);
    return !names.has(pathname) && !names.has(pathname + (pathname.endsWith('/') ? '' : '/') + 'index.html');
  });
  const builtSitemap = await readFile(path.join(output, 'sitemap.xml'), 'utf8');
  const builtCount = [...builtSitemap.matchAll(/<loc>/g)].length;
  check(!missing.length, `Sitemap: live=${urls.length}; built=${builtCount}; existing=${urls.length - missing.length}; missing=${missing.length} ${JSON.stringify(missing)}`);
  check(inventory.every(file => file.bytes <= limit) && inventory.length <= 20000, `Assets: files=${inventory.length}; bytes=${inventory.reduce((sum, file) => sum + file.bytes, 0)}; max=${Math.max(...inventory.map(file => file.bytes))}; over25MiB=${inventory.filter(file => file.bytes > limit).length}`);
  const robots = await get(live + '/robots.txt', 'robots.txt');
  check(robots.status === 200 && robots.body.equals(await readFile(path.join(output, 'robots.txt'))), `robots.txt live byte equality: HTTP ${robots.status}; ${robots.bytes} bytes`);
  const remoteHeaders = await get(live + '/_headers', 'headers-body');
  const headerBytesEqual = remoteHeaders.body.equals(await readFile(path.join(output, '_headers')));
  // The literal requested byte-equality check is deliberately strict and fails:
  // Netlify hides this file. The supported HTTP-value comparison follows.
  check(remoteHeaders.status === 200 && headerBytesEqual, `_headers live file byte equality: HTTP ${remoteHeaders.status}; equal=${headerBytesEqual} (Netlify consumes this file)`);
  const sourceHeaders = await readFile(path.join(root, '_headers'));
  check(sourceHeaders.equals(await readFile(path.join(output, '_headers'))), '_headers equals repository root bytes');
  const [before, after] = await Promise.all([head(live + '/'), head(local + '/')]);
  for (const line of sourceHeaders.toString().split(/\r?\n/).filter(line => /^\s+\S.*:/.test(line))) {
    const split = line.indexOf(':');
    const name = line.slice(0, split).trim().toLowerCase();
    const value = line.slice(split + 1).trim();
    check(before.headers[name] === value && after.headers[name] === value, `Header ${name}: source=live=Pages ${before.headers[name] === value && after.headers[name] === value}`);
  }
  const redirectText = await readFile(path.join(output, '_redirects'), 'utf8');
  const redirectLines = redirectText.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  const dynamic = redirectLines.filter(line => /\*|:[A-Za-z]/.test(line.split(/\s+/)[0])).length;
  check(redirectLines.length - dynamic <= 2000 && dynamic <= 100 && !/30[12378]!/.test(redirectText), `Redirect syntax: static=${redirectLines.length - dynamic}; dynamic=${dynamic}; no force flags`);
  for (const item of await trackedLargeFiles()) {
    const url = '/' + item.repoPath.replace(/^content\//, '');
    const target = 'https://raw.githubusercontent.com/rsquaredacademy-infra/blog/master/' + item.repoPath;
    const [response, remote] = await Promise.all([head(new URL(url, local).href), head(target)]);
    check(response.status === 302 && response.location === target, `Large redirect ${url}: ${response.status} ${response.location}`);
    const download = await get(new URL(url, local).href, path.basename(item.repoPath), true);
    const typeOk = item.repoPath.endsWith('.csv') ? /^text\/(?:plain|csv)\b/.test(download.contentType) : /^(?:application\/(?:octet-stream|gzip)|binary\/octet-stream)\b/.test(download.contentType);
    const signatureOk = !item.repoPath.endsWith('.gz') || download.body.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b]));
    check(remote.status === 200 && download.status === 200 && typeOk && signatureOk && download.bytes === Number(remote.headers['content-length']), `Full download ${item.repoPath}: HEAD=${remote.status}; GET=${download.status}; Content-Type=${download.contentType}; expected=${remote.headers['content-length']}; downloaded=${download.bytes}; localCheckout=${item.bytes}`);
    check(!names.has(url) && !names.has('/' + item.repoPath), `Excluded oversized ${item.repoPath}`);
  }
  // Also verify the XLSX example, which is below the upload limit.
  const xlsx = 'https://raw.githubusercontent.com/rsquaredacademy-infra/blog/master/content/post/online-retail.xlsx';
  const xlsxHead = await head(xlsx);
  const xlsxGet = await get(xlsx, 'online-retail.xlsx', true);
  check(xlsxHead.status === 200 && xlsxGet.status === 200 && /application\/(?:octet-stream|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)/.test(xlsxGet.contentType) && xlsxGet.body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && xlsxGet.bytes === Number(xlsxHead.headers['content-length']), `XLSX raw: HEAD=${xlsxHead.status}; GET=${xlsxGet.status}; Content-Type=${xlsxGet.contentType}; expected=${xlsxHead.headers['content-length']}; downloaded=${xlsxGet.bytes}`);
  for (const pathname of ['/', '/posts/introducing-pkginfo/', '/posts/working-with-databases-using-r/', '/posts/market-basket-analysis-in-r/', '/2019/07/05/introducing-pkginfo/', '/post/transaction_data.csv', '/__cf_pages_missing_20261222']) {
    const result = await get(new URL(pathname, local).href, 'smoke');
    const expected = pathname.includes('__cf_pages_missing') ? 404 : pathname === '/post/transaction_data.csv' ? 302 : pathname === '/2019/07/05/introducing-pkginfo/' ? 301 : 200;
    check(result.status === expected, `Smoke ${pathname}: expected=${expected}; actual=${result.status}; bytes=${result.bytes}`);
    if (expected === 404) check(result.body.equals(await readFile(path.join(output, '404.html'))), 'Missing-path response equals 404.html bytes');
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
console.log(`\n${failures} failed checks.`);
process.exitCode = failures ? 1 : 0;
