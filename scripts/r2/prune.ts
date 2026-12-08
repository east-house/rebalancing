/**
 * Frees R2 space by deleting objects nothing reads (see pruneCandidates.ts).
 *
 *   npm run r2:prune                       # dry run: lists what would go, deletes nothing
 *   npm run r2:prune -- --diagnostics      # dry run including the retired price-diagnostics/ folder
 *   npm run r2:prune -- --apply [--diagnostics]
 *
 * Uses the MARKET_DATA binding of wrangler.jsonc through Wrangler (needs `npx wrangler login`).
 * Listing ~10,000 objects takes about ten minutes. With --apply the manifests are read again just
 * before deleting, so an object a newer publication started using is kept.
 */
import { writeFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";

import { pruneCandidates, type Manifests, type StoredObject } from "./pruneCandidates";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const DIAGNOSTICS = args.includes("--diagnostics");
const MIN_AGE_DAYS = 7;
const DELETE_BATCH = 1000;
const LIST_FILE = "r2-prune-candidates.txt";

interface Bucket {
  list(options: { cursor?: string; limit: number }): Promise<{ objects: StoredObject[]; truncated: boolean; cursor?: string }>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  delete(keys: string[]): Promise<void>;
}

async function listAll(bucket: Bucket): Promise<StoredObject[]> {
  const all: StoredObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    all.push(...page.objects.map(({ key, size, uploaded }) => ({ key, size, uploaded })));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return all;
}

async function readManifests(bucket: Bucket, objects: StoredObject[]): Promise<Manifests> {
  const products = objects.map((o) => o.key.match(/^report-publications\/([^/]+)\/current\.json$/)?.[1]).filter((p): p is string => Boolean(p));
  const manifests: Manifests = {};
  for (const product of products) {
    const body = await bucket.get(`report-publications/${product}/current.json`);
    if (!body) throw new Error(`current.json of ${product} disappeared while listing; nothing deleted`);
    manifests[product] = JSON.parse(await body.text());
  }
  return manifests;
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

async function main() {
  const { env, dispose } = await getPlatformProxy<{ MARKET_DATA: Bucket }>({ configPath: "wrangler.jsonc", remoteBindings: true });
  try {
    const bucket = env.MARKET_DATA;
    const objects = await listAll(bucket);
    const options = { now: Date.now(), minAgeDays: MIN_AGE_DAYS, diagnostics: DIAGNOSTICS };
    const candidates = pruneCandidates(objects, await readManifests(bucket, objects), options);
    const total = objects.reduce((sum, o) => sum + o.size, 0);
    const freed = candidates.reduce((sum, o) => sum + o.size, 0);
    writeFileSync(LIST_FILE, candidates.map((o) => `${o.uploaded.toISOString()}\t${o.size}\t${o.key}`).join("\n") + "\n");
    console.log(`bucket: ${objects.length} objects, ${mb(total)}`);
    console.log(`candidates: ${candidates.length} objects, ${mb(freed)} (list in ${LIST_FILE})`);
    if (!APPLY) {
      console.log("dry run: nothing deleted. Re-run with --apply to delete.");
      return;
    }
    // Read the manifests again right before deleting; keep anything a newer publication uses.
    const fresh = pruneCandidates(candidates, await readManifests(bucket, objects), options);
    for (let i = 0; i < fresh.length; i += DELETE_BATCH) {
      await bucket.delete(fresh.slice(i, i + DELETE_BATCH).map((o) => o.key));
      console.log(`deleted ${Math.min(i + DELETE_BATCH, fresh.length)} / ${fresh.length}`);
    }
    console.log(`done: freed ${mb(fresh.reduce((sum, o) => sum + o.size, 0))}`);
  } finally {
    await dispose();
  }
}

await main();
