// Commander process spawner with JSONL event collection.

import { spawn } from "child_process";
import { createInterface } from "readline";
import { readFileSync, writeFileSync } from "fs";

export interface CommanderOptions {
  commanderPath: string;
  model: string;
  scenarioPath: string;
  maxTicks: number;
  serverUrl: string;
  session: string;
  openrouterApiKey?: string;
  llmBaseUrl?: string;
  timeoutMs: number;
}

export interface BenchmarkEvent {
  event: string;
  tick: number;
  ts: string;
  [key: string]: unknown;
}

export interface CommanderResult {
  events: BenchmarkEvent[];
  exitCode: number | null;
  stderr: string;
}

export async function runCommander(opts: CommanderOptions): Promise<CommanderResult> {
  const args = [
    "run", opts.commanderPath,
    "--model", opts.model,
    "--file", opts.scenarioPath,
    "--url", opts.serverUrl,
    "--session", opts.session,
    "--benchmark",
  ];

  // Build env for child process. In sandboxed environments (nono), process.env
  // may be empty — fall back to reading API key from a dotenv file.
  const env: Record<string, string> = { ...process.env as Record<string, string> };
  if (opts.openrouterApiKey) {
    env.OPENROUTER_API_KEY = opts.openrouterApiKey;
  }
  if (opts.llmBaseUrl) {
    env.OLLAMA_BASE_URL = opts.llmBaseUrl;
  }
  // Ensure PATH is set for child process to find dependencies
  if (!env.PATH) {
    env.PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
  }
  return new Promise((resolve) => {
    const events: BenchmarkEvent[] = [];
    let stderr = "";

    const bunPath = process.execPath || "bun";
    const child = spawn(bunPath, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    // Prevent uncaught EPERM from crashing when sandbox blocks kill()
    child.on("error", () => {});

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      try {
        const parsed = JSON.parse(line);
        if (parsed.event) {
          events.push(parsed as BenchmarkEvent);
        }
      } catch {
        // Non-JSON line from commander stdout (logging), ignore
      }
    });

    child.stderr!.on("data", (data) => {
      stderr += data.toString();
    });

    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      // In sandboxed environments, kill() may be blocked. Use disconnect as fallback.
      try { child.kill("SIGTERM"); } catch {}
      // If kill fails, resolve anyway so the runner doesn't hang forever.
      resolve({ events, exitCode: null, stderr: stderr + "\n[smbench] Timeout reached" });
    }, opts.timeoutMs);

    child.on("close", (code) => {
      clearTimeout(timeout);
      if (!timedOut) resolve({ events, exitCode: code, stderr });
    });
  });
}
