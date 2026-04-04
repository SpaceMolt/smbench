#!/usr/bin/env bun
// SMBench Runner — orchestrates benchmark runs across models and scenarios.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { homedir } from "os";
import { join, resolve, dirname } from "path";
import { parse as parseYaml } from "yaml";
import { createAdminClient } from "./lib/admin-client.js";
import { runCommander, type BenchmarkEvent } from "./lib/process.js";
import { scoreRun, aggregateScores, type RunScore, type AggregateScore } from "./lib/scorer.js";
import { generateJsonReport, generateMarkdownReport, type ModelResult, type BenchmarkReport } from "./lib/report.js";
import { startLlmServer, startGameserver, stopServer } from "./lib/server-lifecycle.js";
import type { ChildProcess } from "child_process";

// ─── Config ──────────────────────────────────────────────────

interface ModelConfig {
  id: string;
  label: string;
  category: string;
}

interface LlmConfig {
  base_url: string;
  serve?: string;
}

interface BenchmarkConfig {
  server: {
    url: string;
    admin_token: string;
    tick_rate: number;
  };
  llm?: LlmConfig;
  models: ModelConfig[];
  scenarios: string[];
  runs_per_scenario: number;
  commander_path: string;
  scenarios_dir: string;
}

// ─── CLI ─────────────────────────────────────────────────────

function printUsage(): void {
  console.log(`
SMBench Runner — SpaceMolt AI Benchmark

Usage:
  bun run src/runner.ts --config <path...> [options]

Options:
  --config <path...>    Path(s) to benchmark config YAML (required, accepts multiple)
  --gameserver <path>   Path to gameserver Go project (auto-starts/stops per config)
  --output <dir>        Output directory for results (default: results/)
  --model <id>          Run only this model (skip others in config)
  --scenario <name>     Run only this scenario
  --runs <N>            Override runs_per_scenario from config
  --help                Show this help

Examples:
  bun run src/runner.ts --config config.yaml
  bun run src/runner.ts --config config-qwen3-32b.yaml config-llama-31-8b.yaml --gameserver ../gameserver
  bun run src/runner.ts --config config.yaml --model anthropic/claude-sonnet-4-6 --scenario s1-bootstrap-grind
`);
}

interface CLIArgs {
  configPaths: string[];
  gameserverPath?: string;
  outputDir: string;
  filterModel?: string;
  filterScenario?: string;
  overrideRuns?: number;
}

function parseArgs(): CLIArgs | null {
  const args = process.argv.slice(2);
  const configPaths: string[] = [];
  let gameserverPath: string | undefined;
  let outputDir = "results";
  let filterModel: string | undefined;
  let filterScenario: string | undefined;
  let overrideRuns: number | undefined;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--config":
        // Consume all following args that don't start with -- as config paths
        while (i + 1 < args.length && !args[i + 1].startsWith("--")) {
          configPaths.push(args[++i]);
        }
        break;
      case "--gameserver":
        gameserverPath = args[++i];
        break;
      case "--output":
        outputDir = args[++i] || outputDir;
        break;
      case "--model":
        filterModel = args[++i];
        break;
      case "--scenario":
        filterScenario = args[++i];
        break;
      case "--runs":
        overrideRuns = parseInt(args[++i] || "0", 10);
        break;
      case "--help":
      case "-h":
        printUsage();
        process.exit(0);
    }
  }

  if (configPaths.length === 0) {
    console.error("Error: --config is required");
    printUsage();
    return null;
  }

  return { configPaths, gameserverPath, outputDir, filterModel, filterScenario, overrideRuns };
}

// ─── Transcript saving ──────────────────────────────────────

const SENSITIVE_PATTERNS = [
  /registration_code["']?\s*[:=]\s*["'][^"']+["']/gi,
  /password["']?\s*[:=]\s*["'][^"']+["']/gi,
  /token["']?\s*[:=]\s*["'][^"']+["']/gi,
  /api[_-]?key["']?\s*[:=]\s*["'][^"']+["']/gi,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
];

function scrubSensitive(text: string): string {
  let scrubbed = text;
  for (const pattern of SENSITIVE_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, (match) => {
      const eqIdx = match.search(/[:=]/);
      if (eqIdx >= 0) {
        return match.slice(0, eqIdx + 1) + ' "[REDACTED]"';
      }
      return "[REDACTED]";
    });
  }
  return scrubbed;
}

function saveTranscript(
  outputDir: string,
  modelId: string,
  scenarioId: string,
  run: number,
  events: import("./lib/process.js").BenchmarkEvent[],
): void {
  const modelSlug = modelId.replace(/\//g, "-");
  const dir = join(outputDir, "transcripts", modelSlug);
  mkdirSync(dir, { recursive: true });
  const lines = events.map((e) => scrubSensitive(JSON.stringify(e)));
  writeFileSync(join(dir, `${scenarioId}-r${run}.jsonl`), lines.join("\n") + "\n");
}

// ─── Key file fallback (for sandboxed envs where process.env is empty) ───

const KEY_FILE_PATHS = [
  "/private/tmp/.smbench-openrouter-key",
  join(homedir(), ".smbench-openrouter-key"),
];

function tryReadKeyFile(): string | undefined {
  for (const p of KEY_FILE_PATHS) {
    try {
      const key = readFileSync(p, "utf-8").trim();
      if (key) return key;
    } catch { /* not found */ }
  }
  return undefined;
}

// ─── Parse port from server URL ─────────────────────────────

function parsePort(url: string): number {
  try {
    return parseInt(new URL(url).port, 10) || 8080;
  } catch {
    return 8080;
  }
}

// ─── Derive output dir name from config filename ────────────

function configOutputDir(baseDir: string, configPath: string): string {
  // config-qwen3-32b.yaml → qwen3-32b
  const base = configPath.replace(/^.*\//, "").replace(/^config-?/, "").replace(/\.yaml$/, "") || "default";
  return join(baseDir, base);
}

// ─── Run a single config ────────────────────────────────────

async function runConfig(
  configPath: string,
  cli: CLIArgs,
): Promise<ModelResult[]> {
  const configText = readFileSync(configPath, "utf-8");
  const config = parseYaml(configText) as BenchmarkConfig;

  const serverUrl = config.server.url.replace(/\/$/, "");
  const commanderUrl = `${serverUrl}/api/v2`;
  const adminToken = config.server.admin_token;
  const runsPerScenario = cli.overrideRuns || config.runs_per_scenario || 2;
  const commanderPath = config.commander_path;
  const scenariosDir = config.scenarios_dir || "scenarios";
  const outputDir = configOutputDir(cli.outputDir, configPath);

  if (!commanderPath) {
    console.error("Error: commander_path is required in config (path to commander's src/commander.ts)");
    return [];
  }

  // ─── Start servers ──────────────────────────────────────
  let llmProcess: ChildProcess | undefined;
  let gameserverProcess: ChildProcess | undefined;

  try {
    // Start LLM server if config specifies one
    if (config.llm?.serve) {
      llmProcess = await startLlmServer(config.llm.serve, config.llm.base_url);
    }

    // Start gameserver if --gameserver was provided
    if (cli.gameserverPath) {
      const port = parsePort(serverUrl);
      gameserverProcess = await startGameserver(
        cli.gameserverPath,
        port,
        adminToken,
        config.server.tick_rate || 2,
      );
    }
  } catch (err) {
    console.error(`[smbench] Failed to start servers for ${configPath}: ${(err as Error).message}`);
    if (llmProcess) await stopServer(llmProcess);
    if (gameserverProcess) await stopServer(gameserverProcess);
    return [];
  }

  // ─── Run benchmarks ─────────────────────────────────────
  const admin = createAdminClient(serverUrl, adminToken);

  let models = config.models;
  if (cli.filterModel) {
    models = models.filter((m) => m.id === cli.filterModel);
    if (models.length === 0) {
      console.error(`Model not found: ${cli.filterModel}`);
      if (llmProcess) await stopServer(llmProcess);
      if (gameserverProcess) await stopServer(gameserverProcess);
      return [];
    }
  }

  let scenarios = config.scenarios;
  if (cli.filterScenario) {
    scenarios = scenarios.filter((s) => s === cli.filterScenario);
    if (scenarios.length === 0) {
      console.error(`Scenario not found: ${cli.filterScenario}`);
      if (llmProcess) await stopServer(llmProcess);
      if (gameserverProcess) await stopServer(gameserverProcess);
      return [];
    }
  }

  console.log(`  Output: ${outputDir}`);
  console.log(`  Server: ${serverUrl}`);
  console.log(`  Commander: ${commanderPath}`);
  console.log(`  Models: ${models.length}`);
  console.log(`  Scenarios: ${scenarios.length}`);
  console.log(`  Runs per scenario: ${runsPerScenario}`);
  console.log(`  Total runs: ${models.length * scenarios.length * runsPerScenario}`);
  if (config.llm?.base_url) {
    console.log(`  LLM endpoint: ${config.llm.base_url}`);
  }
  console.log("");

  mkdirSync(outputDir, { recursive: true });

  const allModelResults: ModelResult[] = [];

  try {
    for (const model of models) {
      console.log(`\n${"=".repeat(60)}`);
      console.log(`MODEL: ${model.label} (${model.id})`);
      console.log(`${"=".repeat(60)}`);

      const scenarioResults: Record<string, AggregateScore> = {};

      for (const scenarioId of scenarios) {
        const scenarioPath = resolve(scenariosDir, `${scenarioId}.md`);
        if (!existsSync(scenarioPath)) {
          console.error(`  Scenario file not found: ${scenarioPath}`);
          continue;
        }

        console.log(`\n  Scenario: ${scenarioId}`);
        const runs: RunScore[] = [];

        for (let run = 1; run <= runsPerScenario; run++) {
          console.log(`    Run ${run}/${runsPerScenario}...`);

          // Reset server state (non-fatal — endpoint may not exist)
          try {
            await admin.reset();
            console.log(`    Server reset OK`);
          } catch (err) {
            console.log(`    Server reset skipped: ${(err as Error).message?.includes("404") ? "endpoint not available" : err}`);
          }

          // Determine max ticks from scenario (default 200)
          const scenarioContent = readFileSync(scenarioPath, "utf-8");
          const tickMatch = scenarioContent.match(/(\d+)\s+ticks/);
          const maxTicks = tickMatch ? parseInt(tickMatch[1], 10) : 200;

          // Run commander
          const sessionName = `bench-${model.id.replace(/\//g, "-")}-${scenarioId}-r${run}`;
          const timeoutMs = maxTicks * (config.server.tick_rate || 2) * 1000 * 2; // 2x safety margin

          const result = await runCommander({
            commanderPath,
            model: model.id,
            scenarioPath,
            maxTicks,
            serverUrl: commanderUrl,
            session: sessionName,
            openrouterApiKey: process.env.OPENROUTER_API_KEY || tryReadKeyFile(),
            llmBaseUrl: config.llm?.base_url,
            timeoutMs,
          });

          console.log(`    Commander exited (code=${result.exitCode}, events=${result.events.length})`);
          if (result.stderr) {
            console.log(`    Commander stderr: ${result.stderr.slice(0, 500)}`);
          }

          // Get player stats from server
          let playerStats: Record<string, unknown> = {};
          try {
            playerStats = await admin.getPlayerStats(sessionName);
          } catch {
            console.log(`    Could not fetch player stats (player may not have registered)`);
          }

          // Save JSONL transcript (scrubbed)
          saveTranscript(outputDir, model.id, scenarioId, run, result.events);

          // Score the run
          const runScore = scoreRun(scenarioId, result.events, playerStats);
          runs.push(runScore);
          console.log(`    Score: ${runScore.score} (pass: ${runScore.pass})`);
          if (Object.keys(runScore.metrics).length > 0) {
            const metricStr = Object.entries(runScore.metrics)
              .map(([k, v]) => `${k}=${typeof v === "number" ? v.toFixed(1) : v}`)
              .join(", ");
            console.log(`    Metrics: ${metricStr}`);
          }
        }

        scenarioResults[scenarioId] = aggregateScores(runs);
        console.log(`  ${scenarioId} aggregate: avg=${scenarioResults[scenarioId].averageScore}, pass_rate=${scenarioResults[scenarioId].passRate}`);
      }

      // Compute composite score (simple average of scenario averages)
      const scenarioScores = Object.values(scenarioResults).map((s) => s.averageScore);
      const compositeScore = scenarioScores.length > 0
        ? scenarioScores.reduce((a, b) => a + b, 0) / scenarioScores.length
        : 0;

      const modelResult: ModelResult = {
        model,
        scenarios: scenarioResults,
        compositeScore: Math.round(compositeScore * 10) / 10,
      };
      allModelResults.push(modelResult);
      console.log(`\n  Composite: ${modelResult.compositeScore}`);
    }
  } finally {
    // ─── Stop servers ───────────────────────────────────────
    if (gameserverProcess) await stopServer(gameserverProcess);
    if (llmProcess) await stopServer(llmProcess);
  }

  // ─── Generate per-config report ───────────────────────────
  if (allModelResults.length > 0) {
    const report: BenchmarkReport = {
      benchmarkVersion: "1.0.0",
      timestamp: new Date().toISOString(),
      serverVersion: "unknown",
      models: allModelResults,
    };

    const jsonPath = join(outputDir, "results.json");
    const mdPath = join(outputDir, "results.md");

    generateJsonReport(report, jsonPath);
    generateMarkdownReport(report, mdPath);

    console.log(`\n  Results written to: ${outputDir}`);
  }

  return allModelResults;
}

// ─── Main ────────────────────────────────────────────────────

async function main(): Promise<void> {
  const cli = parseArgs();
  if (!cli) process.exit(1);

  // Handle SIGINT/SIGTERM gracefully — the finally blocks in runConfig
  // will clean up child processes when the promise rejects.
  process.on("SIGINT", () => {
    console.log("\n[smbench] Interrupted, shutting down...");
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    console.log("\n[smbench] Terminated, shutting down...");
    process.exit(143);
  });

  let totalConfigs = 0;
  let totalResults = 0;

  for (const configPath of cli.configPaths) {
    console.log(`\n${"#".repeat(60)}`);
    console.log(`CONFIG: ${configPath}`);
    console.log(`${"#".repeat(60)}`);

    totalConfigs++;
    const results = await runConfig(configPath, cli);
    totalResults += results.length;
  }

  console.log(`\n${"=".repeat(60)}`);
  console.log("BENCHMARK COMPLETE");
  console.log(`${"=".repeat(60)}`);
  console.log(`  Configs run: ${totalConfigs}`);
  console.log(`  Models scored: ${totalResults}`);
  console.log(`  Results in: ${cli.outputDir}/`);
}

main().catch((err) => {
  console.error(`Fatal: ${err.message || err}`);
  process.exit(1);
});
