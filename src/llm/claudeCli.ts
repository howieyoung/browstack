import { spawn } from "node:child_process";
import os from "node:os";
import type { LLMProvider } from "./provider.js";

/**
 * Text in, text out, nothing else. Prompts contain web pages, and by default `claude -p` is a full agent: it
 * has Bash, file access and web search, runs whatever the user's own settings pre-approve without asking,
 * and loads their CLAUDE.md, memory, hooks and MCP servers. A page with hidden instructions must find none of that.
 *   --tools ""            no built-in tools, so nothing to run, read or write
 *   --strict-mcp-config   no MCP servers
 *   --safe-mode           no CLAUDE.md, memory, hooks, skills or plugins; sign-in and model choice still apply
 * Never loosen these (SECURITY.md; checked by scripts/security-gates.sh). An older CLI that doesn't know a flag
 * refuses to start, which is the right way to fail. scripts/heartbeat.mjs uses the same flags, so that shows
 * up in the daily check and not on publishing day.
 */
export const ISOLATION_ARGS: readonly string[] = ["--tools", "", "--strict-mcp-config", "--safe-mode"];

/**
 * Uses the local Claude Code CLI (claude -p) as the LLM — rides the user's existing subscription, no separate API key to manage.
 * Requires having run claude /login in the terminal first.
 * Optionally specify a model (e.g. "opus") and a high thinking level — heavy jobs like the cover SVG fallback use the strongest configuration.
 */
export class ClaudeCliProvider implements LLMProvider {
  readonly name = "claude-cli";

  constructor(
    private readonly cliOpts: { model?: string; highEffort?: boolean; timeoutMs?: number } = {},
  ) {}

  complete(opts: { system?: string; prompt: string; maxTokens?: number }): Promise<string> {
    return new Promise((resolve, reject) => {
      // Keep the full environment (needed for Keychain credentials), only removing the Claude session variables that interfere with auth
      const env: Record<string, string | undefined> = { ...process.env };
      for (const key of Object.keys(env)) {
        if (
          key === "ANTHROPIC_BASE_URL" ||
          key === "CLAUDECODE" ||
          key === "CLAUDE_AGENT_SDK_VERSION" ||
          key === "CLAUDE_EFFORT" ||
          key.startsWith("CLAUDE_CODE_")
        ) {
          delete env[key];
        }
      }
      if (this.cliOpts.highEffort) env.CLAUDE_EFFORT = "high";
      const args = [
        "-p",
        ...ISOLATION_ARGS,
        // Our instructions go in the system prompt, apart from the web text in the prompt
        ...(opts.system ? ["--system-prompt", opts.system] : []),
        ...(this.cliOpts.model ? ["--model", this.cliOpts.model] : []),
      ];
      // A neutral directory: the CLI puts its working directory into the context, and this one says nothing about the user
      const child = spawn("claude", args, { env, cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      // Batch jobs (classify/summarize/draw) all run offline; with cold start + token refresh, 3 minutes isn't enough — default to 10 minutes
      const timeoutMs = this.cliOpts.timeoutMs ?? 600_000;
      const timer = setTimeout(() => {
        child.kill();
        // Include whatever the process had produced before it was killed — distinguishes a true
        // hang (nothing at all) from a slow-but-working call cut off mid-stream, which is otherwise
        // indistinguishable from the outside and impossible to diagnose after the fact.
        const partial = (out || err).trim();
        const hint = partial ? ` — partial output: ${partial.slice(0, 200)}` : " — no output was produced before the kill";
        reject(new Error(`claude-cli timed out (${Math.round(timeoutMs / 1000)}s)${hint}`));
      }, timeoutMs);
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (err += d.toString()));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0 && out.trim()) {
          resolve(out.trim());
        } else {
          const message = (err || out).slice(0, 300);
          const hint = /unknown option/i.test(message)
            ? "this Claude Code CLI is too old to run without tools; update it with: claude update"
            : "if it shows not logged in, run claude /login in the terminal first";
          reject(new Error(`claude-cli exit ${code}: ${message} (${hint})`));
        }
      });
      child.stdin.on("error", () => {}); // the CLI quit before reading the prompt; "close" reports why
      child.stdin.write(opts.prompt);
      child.stdin.end();
    });
  }
}
