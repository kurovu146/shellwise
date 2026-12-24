import { describe, test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { generateBashScript } from "../../src/cli/init";

const bash = process.platform === "win32" ? null : Bun.which("bash");

/** Types `lines` into an interactive bash; returns each command it handed to `shellwise add`. */
function captured(lines: string[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), "sw-bash-"));
  try {
    const log = join(dir, "log");
    mkdirSync(join(dir, "bin"));
    // Stands in for the binary: `add --command <cmd> ...`.
    const stub = join(dir, "bin", "shellwise");
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\0' "$3" >> '${log}'\n`);
    chmodSync(stub, 0o755);
    writeFileSync(join(dir, "rc"), generateBashScript("shellwise"));
    const env: Record<string, string | undefined> = {
      ...process.env,
      HOME: dir,
      HISTFILE: join(dir, "history"),
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
    };
    for (const name of ["HISTCONTROL", "HISTIGNORE", "HISTTIMEFORMAT", "PROMPT_COMMAND"]) delete env[name];
    Bun.spawnSync([bash!, "--noprofile", "--rcfile", join(dir, "rc"), "-i"], {
      env,
      stdin: Buffer.from([...lines, "wait; exit", ""].join("\n")),
      stdout: "ignore",
      stderr: "ignore",
      timeout: 20_000,
    });
    return existsSync(log) ? readFileSync(log, "utf-8").split("\0").filter(Boolean) : [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!bash)("bash capture", () => {
  test("hands over the command as typed, leading space included", () => {
    // `add` drops a command that starts with a space; it has to see the space.
    const commands = captured(["true plain", " true secret"]);
    expect(commands).toContain("true plain");
    expect(commands).toContain(" true secret");
    expect(commands).not.toContain("true secret");
  });
});
