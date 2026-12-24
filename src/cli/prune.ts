import { pruneOlderThan } from "../db/queries";

const USAGE = "Usage: shellwise prune --days <n>   Remove entries not used for n days (n >= 1)";

/**
 * The n of `--days <n>` / `--days=<n>`; null for any other command line.
 * Strict on purpose: pruning cannot be undone, so nothing is guessed.
 */
function parseDays(args: string[]): number | null {
  const match = args.join("=").match(/^--days=(\d+)$/);
  const days = match ? Number(match[1]) : 0;
  return days >= 1 ? days : null;
}

/** Returns the exit code. */
export function runPrune(args: string[]): number {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const days = parseDays(args);
  if (days === null) {
    console.error(USAGE);
    return 1;
  }
  const deleted = pruneOlderThan(days);
  console.log(`Pruned ${deleted} entries older than ${days} days.`);
  return 0;
}
