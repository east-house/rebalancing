/**
 * Which R2 objects can go. The Worker and the pipelines read a product's data only through
 * `report-publications/{product}/current.json`, whose manifest maps each logical file to an
 * immutable `objects/{sha256}` key. A republished file gets a new object and the manifest stops
 * pointing at the old one, which nothing reads again. Objects younger than the safety window are
 * kept: a publication job stages its objects before it commits the manifest.
 */
export interface StoredObject { key: string; size: number; uploaded: Date }

export type Manifests = Record<string, { objects?: Record<string, { key?: string }> }>;

export interface PruneOptions {
  now: number;
  minAgeDays: number;
  /** Also select `price-diagnostics/`, written by a pipeline step that was removed (no reader in the code). */
  diagnostics: boolean;
}

const PUBLICATION_OBJECT = /^report-publications\/[^/]+\/objects\//;
const DIAGNOSTICS_PREFIX = "price-diagnostics/";
const DAY_MS = 86_400_000;

export function referencedKeys(manifests: Manifests): Set<string> {
  const keys = new Set<string>();
  for (const manifest of Object.values(manifests)) {
    for (const entry of Object.values(manifest.objects ?? {})) if (entry.key) keys.add(entry.key);
  }
  return keys;
}

export function pruneCandidates(objects: StoredObject[], manifests: Manifests, options: PruneOptions): StoredObject[] {
  // Without manifests every publication object would look unused: select nothing.
  if (Object.keys(manifests).length === 0) return [];
  const inUse = referencedKeys(manifests);
  const cutoff = options.now - options.minAgeDays * DAY_MS;
  return objects.filter((object) => {
    if (object.uploaded.getTime() > cutoff) return false;
    if (PUBLICATION_OBJECT.test(object.key)) return !inUse.has(object.key);
    return options.diagnostics && object.key.startsWith(DIAGNOSTICS_PREFIX);
  });
}
