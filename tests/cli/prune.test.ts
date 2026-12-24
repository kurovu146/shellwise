// `prune` deletes for good, so a command line it does not fully understand
// must delete nothing. It used to fall back to 90 days for `--help` and
// `--days=365`, and `--days -5` emptied the history.
import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { removeDir } from "../win/console-harness";

const ENTRY = join(import.meta.dir, "..", "..", "src", "index.ts");
const DAY = 24 * 3600_000;

let dir: string;
let env: Record<string, string | undefined>;

function sw(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, ENTRY, ...args], { env });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

function withDb<T>(fn: (db: Database) => T): T {
  const db = new Database(join(dir, "shellwise", "history.db"));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const left = () =>
  withDb((db) =>
    db
      .query<{ command: string }, []>("SELECT command FROM command_stats ORDER BY command")
      .all()
      .map((r) => r.command)
  );

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sw-prune-"));
  // No daemon behind this socket: `add` writes the DB itself.
  env = { ...process.env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir, SHELLWISE_DAEMON_SOCKET: join(dir, "none.sock") };
  sw("add", "--command", "old command");
  withDb((db) => {
    db.run("UPDATE commands SET created_at = created_at - ?", [100 * DAY]);
    db.run("UPDATE command_stats SET last_used_at = last_used_at - ?", [100 * DAY]);
  });
  sw("add", "--command", "recent command");
});
afterEach(() => removeDir(dir));

describe("prune", () => {
  test.each([[["--days", "90"]], [["--days=90"]]])("%p removes what is older than that", (args) => {
    const r = sw("prune", ...args);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Pruned 1 entries older than 90 days.");
    expect(left()).toEqual(["recent command"]);
  });

  test("--days=365 is honoured", () => {
    const r = sw("prune", "--days=365");
    expect(r.code).toBe(0);
    expect(left()).toEqual(["old command", "recent command"]);
  });

  test("--help prints the usage and deletes nothing", () => {
    const r = sw("prune", "--help");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Usage: shellwise prune --days <n>");
    expect(left()).toEqual(["old command", "recent command"]);
  });

  test.each([
    [[]],
    [["--days"]],
    [["--days="]],
    [["--days", "-5"]],
    [["--days", "0"]],
    [["--days", "abc"]],
    [["--days", "30d"]],
    [["--day", "30"]],
    [["30"]],
    [["--days", "30", "--dry-run"]],
  ])("%p is refused and deletes nothing", (args: string[]) => {
    const r = sw("prune", ...args);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Usage: shellwise prune --days <n>");
    expect(left()).toEqual(["old command", "recent command"]);
  });
});
