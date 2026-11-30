/**
 * Which unit animation files this build actually ships.
 *
 * Mixamo motion (`{name}.anim.bin` at the units root) is generated locally
 * and never committed, so a public or packed-sprites build does not have it.
 * Asking for those files anyway produces a console 404 for every body, then
 * the loader correctly falls back to sprites. The Vite build stamps the
 * files that are on disk into `__UNIT_ANIMS__`, and the loader only fetches
 * those. The atlas/sprite fallback is unchanged.
 */
declare const __UNIT_ANIMS__: string[] | undefined;

/** Paths relative to `assets/units/`, e.g. `spearman.anim.bin`, `0ad/lord.anim.bin`. */
export function shippedUnitAnims(): readonly string[] | undefined {
  return typeof __UNIT_ANIMS__ !== 'undefined' ? __UNIT_ANIMS__ : undefined;
}

/**
 * Whether the loader should request `file`.
 *
 * A stamped manifest is authoritative: missing files are not probed.
 * With no manifest (a test or an unconfigured bundler) the old optional
 * fetch is kept, so a developer tree that does have Mixamo files still
 * loads them.
 */
export function shouldFetchAnim(
  available: readonly string[] | undefined, file: string,
): boolean {
  if (available) return available.includes(file);
  return true;
}

/** Build a manifest from directory listings of `units/` and `units/0ad/`. */
export function animPathsFromDirListing(
  rootFiles: readonly string[], zeroAdFiles: readonly string[],
): string[] {
  const out: string[] = [];
  for (const name of rootFiles) if (name.endsWith('.anim.bin')) out.push(name);
  for (const name of zeroAdFiles) if (name.endsWith('.anim.bin')) out.push(`0ad/${name}`);
  return out.sort();
}
