// A multi-line command sent raw over the line-based protocol was cut at its
// first line and lost, and its other lines ran as requests of their own: a
// heredoc holding a line `STOP` shut the daemon down.
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { removeDir } from "../win/console-harness";

const ENTRY = join(import.meta.dir, "..", "..", "src", "index.ts");

let dir: string;
let env: Record<string, string | undefined>;
const sw = (...args: string[]) => Bun.spawnSync([process.execPath, ENTRY, ...args], { env }).stdout.toString();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "sw-multi-"));
  env = { ...process.env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir, SHELLWISE_DAEMON_SOCKET: join(dir, "d.sock") };
  expect(sw("daemon", "start")).toContain("Daemon started");
});
afterAll(() => {
  sw("daemon", "stop");
  removeDir(dir);
});

describe("add with a multi-line command", () => {
  test("is stored whole, and none of its lines runs as a request", async () => {
    sw("add", "--command", "cat <<X\nSTOP\nX", "--exit-code", "0");
    // A daemon told to stop leaves 50 ms later.
    await Bun.sleep(300);
    expect(sw("daemon", "status")).toContain("Daemon running");

    const db = new Database(join(dir, "shellwise", "history.db"), { readonly: true });
    const rows = db.query<{ command: string }, []>("SELECT command FROM command_stats").all();
    db.close();
    expect(rows.map((r) => r.command)).toEqual(["cat <<X STOP X"]);
  });
});
