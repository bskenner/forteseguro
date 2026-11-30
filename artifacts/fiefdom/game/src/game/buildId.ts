/**
 * The id shown next to the version on the title screen and in a bug report.
 *
 * Prefers an explicit `FIEFDOM_BUILD_ID`, then a git short sha, then a
 * short fallback such as "dev". Vite stamps the result into `__BUILD_ID__`
 * at build time so a published build can be told apart from another of the
 * same package version.
 */
export function resolveBuildId(opts: {
  env?: string | undefined;
  gitShort?: string | null;
  fallback?: string;
}): string {
  const fromEnv = opts.env?.trim();
  if (fromEnv) return fromEnv;
  const sha = opts.gitShort?.trim() ?? '';
  // git rev-parse --short is typically 7 hex chars; accept a slightly
  // longer unique prefix, but never a sentence or a path.
  if (/^[0-9a-f]{4,40}$/i.test(sha)) return sha.length > 12 ? sha.slice(0, 12) : sha;
  return opts.fallback ?? 'dev';
}
