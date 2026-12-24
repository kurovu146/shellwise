/**
 * Simple text protocol over Unix socket.
 * Request:  COMMAND\targ1\targ2\n
 * Response: line1\nline2\n\n  (empty line = end)
 *
 * Every reply ends with that blank line, including one with no body at all
 * ("\n\n"). Clients read the stream by scanning for the terminator, so a reply
 * that stops short of it is never recognised as finished and the next one is
 * read as its continuation.
 */

import { tmpdir, userInfo } from "os";
import { join } from "path";

export type RequestType = "SUGGEST" | "ADD" | "STOP" | "PING";

export interface SuggestRequest {
  type: "SUGGEST";
  query: string;
  limit: number;
  /** Client speaks v2: it wants `<source>\t<command>` lines back. */
  tagged: boolean;
}

export type SuggestSource = "history" | "common";

export interface AddRequest {
  type: "ADD";
  command: string;
  cwd: string;
  exitCode: number;
  duration: number;
  session: string;
  shell: string;
}

export interface StopRequest {
  type: "STOP";
}

export interface PingRequest {
  type: "PING";
}

export type Request = SuggestRequest | AddRequest | StopRequest | PingRequest;

/** A request is one tab-separated line: a tab or line break inside a value would split it. */
const field = (value: string) => value.replace(/[\t\r\n]/g, " ");

export function serializeRequest(req: Request): string {
  switch (req.type) {
    case "SUGGEST":
      return `SUGGEST\t${field(req.query)}\t${req.limit}${req.tagged ? "\tv2" : ""}\n`;
    case "ADD":
      return `ADD\t${field(req.command)}\t${field(req.cwd)}\t${req.exitCode}\t${req.duration}\t${field(req.session)}\t${field(req.shell)}\n`;
    case "STOP":
      return `STOP\n`;
    case "PING":
      return `PING\n`;
  }
}

export function parseRequest(raw: string): Request | null {
  const line = raw.trim();
  const parts = line.split("\t");
  const type = parts[0] as RequestType;

  switch (type) {
    case "SUGGEST":
      return {
        type: "SUGGEST",
        query: parts[1] || "",
        limit: parseInt(parts[2]) || 5,
        // A shell from an older install sends no marker at all; it must keep
        // getting the bare-command format it knows how to parse.
        tagged: parts[3] === "v2",
      };
    case "ADD": {
      // Distinguish a real 0 from an unparseable/missing field (a desynced
      // line must not masquerade as a successful exit code 0).
      const exit = parseInt(parts[3]);
      const dur = parseInt(parts[4]);
      return {
        type: "ADD",
        command: parts[1] || "",
        cwd: parts[2] || "",
        exitCode: Number.isNaN(exit) ? -1 : exit,
        duration: Number.isNaN(dur) ? 0 : dur,
        session: parts[5] || "",
        shell: parts[6] || "",
      };
    }
    case "STOP":
      return { type: "STOP" };
    case "PING":
      return { type: "PING" };
    default:
      return null;
  }
}

/**
 * Wire format of a SUGGEST reply. The source goes *before* the command so the
 * client can split on the first tab and keep the rest of the line verbatim.
 */
export function formatSuggestResponse(
  results: { command: string; source: SuggestSource }[],
  tagged: boolean
): string {
  // No hits still means a finished frame: the body is empty and the blank-line
  // terminator follows it. Returning a bare "\n" left the reply incomplete, so a
  // persistent client (zsh's async channel) kept it in its buffer and glued the
  // next answer onto the tail — that answer then carried the previous line's
  // label, failed the "is this still what is on screen?" check, and was
  // dropped. One unmatched query was enough to make suggestions flicker for
  // the rest of the connection.
  if (results.length === 0) return "\n\n";
  const lines = results.map((r) => (tagged ? `${r.source}\t${r.command}` : r.command));
  return lines.join("\n") + "\n\n";
}

export function endpointPaths(env: {
  platform: NodeJS.Platform;
  uid?: number;
  pid: number;
  username: string;
  tmpdir: string;
}): { socket: string; pid: string } {
  if (env.platform === "win32") {
    // %TEMP% is per-user and ACL-protected; chmod means nothing on Windows.
    const user = env.username.replace(/[^A-Za-z0-9_-]/g, "_") || "user";
    const base = join(env.tmpdir, `shellwise-${user}`);
    return { socket: `${base}.sock`, pid: `${base}.pid` };
  }
  const base = `/tmp/shellwise-${env.uid ?? env.pid}`;
  return { socket: `${base}.sock`, pid: `${base}.pid` };
}

function currentUsername(): string {
  // userInfo() throws on accounts without a resolvable user entry.
  try {
    return userInfo().username;
  } catch {
    return process.env.USERNAME || "user";
  }
}

// SHELLWISE_DAEMON_SOCKET is an internal test-isolation hook, not a user
// setting. Deliberately not SHELLWISE_SOCKET: `sw ssh` exports that into
// remote shells as the forwarded-socket path, and the CLI must not obey it.
function currentEndpoint(): { socket: string; pid: string } {
  const override = process.env.SHELLWISE_DAEMON_SOCKET;
  if (override) return { socket: override, pid: override.replace(/\.sock$/, "") + ".pid" };
  return endpointPaths({
    platform: process.platform,
    uid: process.getuid?.(),
    pid: process.pid,
    username: process.platform === "win32" ? currentUsername() : "",
    tmpdir: tmpdir(),
  });
}

export function getSocketPath(): string {
  return currentEndpoint().socket;
}

export function getPidPath(): string {
  return currentEndpoint().pid;
}
