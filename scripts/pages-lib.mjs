import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const live = 'https://blog.rsquaredacademy.com';
export const limit = 25 * 1024 * 1024;
export const pagesNoindex = `
# Cloudflare Pages copies (rsq-*.pages.dev and per-deployment URLs) are
# duplicates of the real hostname: keep them out of search indexes. The
# real hostname matches neither rule and stays indexable.
https://:project.pages.dev/*
  X-Robots-Tag: noindex
https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex
`;
export const run = promisify(execFile);
export const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
export async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlink not allowed: ${name}`);
    if (entry.isDirectory()) result.push(...await files(name));
    else if (entry.isFile()) result.push({ path: name, bytes: (await stat(name)).size });
  }
  return result;
}
export async function rules(source) {
  return (await readFile(path.join(root, source), 'utf8')).split(/\r?\n/).flatMap((text, i) => {
    if (!text.trim() || text.trimStart().startsWith('#')) return [];
    // Four inactive legacy lines contain literal spaces in their source paths.
    // Probe their encoded URLs too instead of silently omitting those lines.
    const fields = text.trim().match(/^(.+?)\s+(\S+?)(?:\s+(30[12378]!?))?$/);
    if (!fields) throw new Error(`${source}:${i + 1}: unsupported rule`);
    const [, from, to, code = '301'] = fields; // Netlify's omitted status is 301.
    if (!/^30[12378]!?$/.test(code)) throw new Error(`${source}:${i + 1}: unsupported status ${code}`);
    return [{ source, line: i + 1, from, to, status: Number(code.replace('!', '')), force: code.endsWith('!') }];
  });
}
export async function head(url) {
  const { stdout } = await run(curl, ['-sS', '-I', '--retry', '2', '--max-time', '45', url], { maxBuffer: 1024 * 1024 });
  const block = stdout.trim().split(/\r?\n\r?\n/).filter(x => /^HTTP\//.test(x)).at(-1);
  if (!block) throw new Error(`No HTTP response: ${url}`);
  const headers = Object.fromEntries(block.split(/\r?\n/).slice(1).map(line => {
    const split = line.indexOf(':');
    return [line.slice(0, split).toLowerCase(), line.slice(split + 1).trim()];
  }));
  return { status: Number(block.match(/^HTTP\/\S+ (\d+)/)[1]), location: headers.location ?? '', headers };
}
export async function trackedLargeFiles() {
  const { stdout } = await run('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 10 * 1024 * 1024 });
  const result = [];
  for (const name of stdout.split('\0').filter(Boolean)) {
    const size = (await stat(path.join(root, name))).size;
    if (size > limit) result.push({ repoPath: name, bytes: size });
  }
  return result;
}
