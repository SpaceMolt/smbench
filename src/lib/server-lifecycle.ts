// Server lifecycle management — start/stop LLM and gameserver child processes.

import { spawn, ChildProcess } from "child_process";

/**
 * Poll a URL until it returns a 2xx response.
 * Throws if the timeout is reached before a healthy response.
 */
export async function waitForHealthy(
  url: string,
  opts: { timeoutMs: number; intervalMs: number },
): Promise<void> {
  const deadline = Date.now() + opts.timeoutMs;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not ready yet — ignore and retry
    }
    await new Promise((r) => setTimeout(r, opts.intervalMs));
  }

  throw new Error(`[smbench] Timed out waiting for healthy response from ${url}`);
}

/**
 * Start an LLM inference server by running `serveCommand` as a shell command.
 * Polls `${baseUrl}/models` until the server is healthy.
 */
export async function startLlmServer(
  serveCommand: string,
  baseUrl: string,
  opts?: { timeoutMs?: number },
): Promise<ChildProcess> {
  const timeoutMs = opts?.timeoutMs ?? 120_000;

  console.log(`[smbench] Starting LLM server: ${serveCommand}`);

  const child = spawn(serveCommand, {
    shell: true,
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env } as Record<string, string>,
  });

  // Prevent uncaught EPERM from crashing when sandbox blocks kill()
  child.on("error", () => {});

  const healthUrl = `${baseUrl}/models`;

  try {
    await waitForHealthy(healthUrl, { timeoutMs, intervalMs: 2_000 });
  } catch (err) {
    try {
      child.kill("SIGKILL");
    } catch {
      // EPERM in sandbox — ignore
    }
    throw err;
  }

  console.log(`[smbench] LLM server is healthy (${healthUrl})`);
  return child;
}

/**
 * Start a SpaceMolt gameserver via `go run ./cmd/server`.
 * Polls the /health endpoint until the server is ready.
 */
export async function startGameserver(
  gameserverPath: string,
  port: number,
  adminToken: string,
  tickRate: number,
  opts?: { timeoutMs?: number },
): Promise<ChildProcess> {
  const timeoutMs = opts?.timeoutMs ?? 30_000;

  console.log(`[smbench] Starting gameserver at ${gameserverPath} on port ${port}`);

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(port),
    ADMIN_API_TOKEN: adminToken,
    TICK_RATE: String(tickRate),
  };

  // Ensure PATH is set for child process to find Go
  if (!env.PATH) {
    env.PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
  }

  const child = spawn("go", ["run", "./cmd/server"], {
    cwd: gameserverPath,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Prevent uncaught EPERM from crashing when sandbox blocks kill()
  child.on("error", () => {});

  const healthUrl = `http://localhost:${port}/health`;

  try {
    await waitForHealthy(healthUrl, { timeoutMs, intervalMs: 1_000 });
  } catch (err) {
    try {
      child.kill("SIGKILL");
    } catch {
      // EPERM in sandbox — ignore
    }
    throw err;
  }

  console.log(`[smbench] Gameserver is healthy (${healthUrl})`);
  return child;
}

/**
 * Gracefully stop a child process. Sends SIGTERM, then SIGKILL after 5 seconds.
 */
export async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) {
    console.log("[smbench] Server already exited");
    return;
  }

  console.log(`[smbench] Stopping server (pid ${child.pid})`);

  try {
    child.kill("SIGTERM");
  } catch (err: any) {
    if (err?.code === "EPERM") {
      console.log("[smbench] EPERM on SIGTERM — sandboxed environment, continuing");
      return;
    }
    throw err;
  }

  // Wait up to 5 seconds for the process to exit
  const exited = await new Promise<boolean>((resolve) => {
    if (child.exitCode !== null) {
      resolve(true);
      return;
    }

    const timeout = setTimeout(() => {
      child.removeListener("close", onClose);
      resolve(false);
    }, 5_000);

    function onClose() {
      clearTimeout(timeout);
      resolve(true);
    }

    child.once("close", onClose);
  });

  if (!exited) {
    console.log("[smbench] Server did not exit after SIGTERM, sending SIGKILL");
    try {
      child.kill("SIGKILL");
    } catch (err: any) {
      if (err?.code === "EPERM") {
        console.log("[smbench] EPERM on SIGKILL — sandboxed environment, continuing");
        return;
      }
      throw err;
    }
  }
}
