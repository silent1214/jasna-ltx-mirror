import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const destination = fileURLToPath(new URL('../data/movies.json', import.meta.url));
const source = 'DowenAI/jasna-ltx-site';
const api = `https://api.github.com/repos/${source}`;
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'jasna-ltx-sync',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function getJson(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(90000) });
      if (response.ok) return await response.json();
      if (![403, 429, 500, 502, 503, 504].includes(response.status) || attempt === 3) {
        throw new Error(`GitHub API HTTP ${response.status} for ${url}`);
      }
      console.warn(`GitHub API HTTP ${response.status}; retrying (${attempt}/3)`);
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`GitHub request failed; retrying (${attempt}/3): ${error.message}`);
    }
    await wait(attempt * 2000);
  }
}

async function getSourceData() {
  const metadata = await getJson(`${api}/contents/data/movies.json`);
  if (!/^[0-9a-f]{40}$/.test(metadata.sha ?? '')) throw new Error('Invalid source file SHA');
  const blob = await getJson(`${api}/git/blobs/${metadata.sha}`);
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
    throw new Error('Unexpected source blob encoding');
  }
  const data = JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8'));
  if (!Array.isArray(data.items) || data.items.length < 1000) {
    throw new Error('Source data is missing or unexpectedly small');
  }
  return data;
}

const itemKey = (item) => String(item?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function mergeMovieData(current, incoming, now = new Date()) {
  if (!Array.isArray(current?.items) || !Array.isArray(incoming?.items)) {
    throw new Error('Both datasets need an items array');
  }
  const seen = new Set(current.items.map(itemKey).filter(Boolean));
  const additions = [];
  for (const item of incoming.items) {
    const key = itemKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    additions.push(item);
  }
  if (additions.length === 0) return { data: current, added: 0 };
  return {
    data: { ...current, items: [...additions, ...current.items], updated_at: now.toISOString() },
    added: additions.length,
  };
}

async function main() {
  const current = JSON.parse(await readFile(destination, 'utf8'));
  const incoming = await getSourceData();
  const { data, added } = mergeMovieData(current, incoming);
  console.log(`Source ${source}: ${incoming.items.length} items; local: ${current.items.length}; new: ${added}`);
  if (added === 0) return;
  const temporary = `${destination}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data), 'utf8');
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
  console.log(`Updated data: ${current.items.length} -> ${data.items.length} items.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}

