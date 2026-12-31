/**
 * CLI runner for HyperLynx OCP full-system simulation and bounded real-provider
 * smoke checks.
 *
 * Flags:
 *   --mode=mock|real               (default: mock)
 *   --smoke                        (runs strictly 1 call per configured provider in real mode)
 *   --max-calls-per-provider=N     (default: 1 in smoke, 5 otherwise)
 *   --max-calls=N                  (alias for --max-calls-per-provider=N)
 *   --max-calls-global=N           (cap across Jev + Tavily + Gemini combined; default: 3 * maxCallsPerProvider)
 *   --max-cost-usd=X               (default: 0.50)
 *   --split=main|held_out|ambiguous|all|extended_all (default: all)
 *   --full-loop                    (enable full end-to-end signal -> S1 -> research -> S2 -> proposal loop)
 *
 * Environment variables read (NEVER printed or logged):
 *   JEV_API_KEY, JEV_API_URL, JEV_MODEL
 *   TAVILY_API_KEY
 *   GEMINI_API_KEY, GEMINI_SYSTEM2_MODEL, GEMINI_API_BASE_URL
 */

import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

function parseArgs(argv) {
  const opts = {
    mode: "mock",
    smoke: false,
    maxCallsPerProvider: null,
    maxCallsGlobal: null,
    maxCostUsd: 0.5,
    split: "all",
    fullLoop: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length).trim().toLowerCase();
      if (val === "mock" || val === "real") opts.mode = val;
      else throw new Error(`Invalid --mode=${val}; expected mock or real.`);
    } else if (arg === "--smoke") {
      opts.smoke = true;
    } else if (arg === "--full-loop") {
      opts.fullLoop = true;
    } else if (arg.startsWith("--max-calls-per-provider=")) {
      const n = Number.parseInt(arg.slice("--max-calls-per-provider=".length), 10);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid --max-calls-per-provider value.`);
      opts.maxCallsPerProvider = n;
    } else if (arg.startsWith("--max-calls=")) {
      const n = Number.parseInt(arg.slice("--max-calls=".length), 10);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid --max-calls value.`);
      opts.maxCallsPerProvider = n;
    } else if (arg.startsWith("--max-calls-global=")) {
      const n = Number.parseInt(arg.slice("--max-calls-global=".length), 10);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid --max-calls-global value.`);
      opts.maxCallsGlobal = n;
    } else if (arg.startsWith("--max-cost-usd=")) {
      const n = Number.parseFloat(arg.slice("--max-cost-usd=".length));
      if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid --max-cost-usd value.`);
      opts.maxCostUsd = n;
    } else if (arg.startsWith("--split=")) {
      const val = arg.slice("--split=".length).trim().toLowerCase();
      if (
        val === "main" ||
        val === "held_out" ||
        val === "ambiguous" ||
        val === "all" ||
        val === "extended_all"
      ) {
        opts.split = val;
      } else {
        throw new Error(
          `Invalid --split=${val}; expected main, held_out, ambiguous, all, or extended_all.`,
        );
      }
    }
  }
  opts.maxCallsPerProvider = opts.maxCallsPerProvider ?? (opts.smoke ? 1 : 5);
  opts.maxCallsGlobal = opts.maxCallsGlobal ?? (opts.smoke ? 3 : opts.maxCallsPerProvider * 3);
  return opts;
}

function scrubSecrets(message, secrets) {
  let out = typeof message === "string" ? message : String(message);
  for (const s of secrets) {
    const trimmed = typeof s === "string" ? s.trim() : "";
    if (trimmed.length >= 4) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  return out;
}

async function runRealSmoke(ocpHost, secrets) {
  const jevKey = process.env.JEV_API_KEY?.trim() ?? "";
  const jevUrl = process.env.JEV_API_URL?.trim() || undefined;
  const jevModel = process.env.JEV_MODEL?.trim() || undefined;
  const tavilyKey = process.env.TAVILY_API_KEY?.trim() ?? "";
  const geminiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  const geminiModel = process.env.GEMINI_SYSTEM2_MODEL?.trim() || undefined;

  const smokeResults = {
    jev: { configured: Boolean(jevKey || jevUrl), attempted: false },
    tavily: { configured: Boolean(tavilyKey), attempted: false },
    gemini: { configured: Boolean(geminiKey), attempted: false },
  };

  // 1. Strictly 1 Jev System 1 call if configured
  if (jevKey || jevUrl) {
    smokeResults.jev.attempted = true;
    const t0 = Date.now();
    try {
      const provider = ocpHost.createJevSystem1Provider({
        apiKey: jevKey || undefined,
        apiUrl: jevUrl,
        model: jevModel,
        timeoutMs: 15_000,
      });
      const out = await provider.assess({
        signalCode: "reliability_error_spike",
        category: "reliability",
        direction: "negative",
        severity: "high",
        scopeKind: "business",
        businessName: "Synthetic Smoke Site",
        title: "Synthetic smoke test error spike",
        summary: "Client errors increased from 1% to 12% across 200 sessions.",
        evidence: [],
        dataQuality: {
          sampleSize: 200,
          windowDays: 30,
          status: "sufficient",
          instrumentedCapabilities: ["observability.traffic", "observability.health"],
          missingCapabilities: [],
          lateEventsCount: 0,
          duplicateEventsCount: null,
          cwvAggregationKind: "weighted_daily_mean",
          blueprintCoverage: { pageCount: 3, sectionCount: 6, interactionCount: 4, funnelCount: 1, coverageLevel: "complete" },
          freshnessAgeMinutes: 10,
        },
        businessContext: null,
        blueprintSummary: null,
        relatedSignalTitles: [],
        observationWindow: {
          from: new Date(Date.now() - 30 * 86_400_000).toISOString(),
          to: new Date().toISOString(),
          windowDays: 30,
          cadence: "statistical_performance",
        },
      });
      smokeResults.jev = {
        configured: true,
        attempted: true,
        ok: true,
        latencyMs: Date.now() - t0,
        tokensUsed: out.tokensUsed,
        estimatedCostMicroUsd: out.estimatedCostMicroUsd,
        outcome: out.assessment?.classification ?? "ok",
      };
    } catch (err) {
      smokeResults.jev = {
        configured: true,
        attempted: true,
        ok: false,
        latencyMs: Date.now() - t0,
        error: scrubSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 200),
      };
    }
  }

  // 2. Strictly 1 Tavily search call if configured
  if (tavilyKey) {
    smokeResults.tavily.attempted = true;
    const t0 = Date.now();
    try {
      const provider = ocpHost.createTavilyResearchProvider({
        apiKey: tavilyKey,
        timeoutMs: 15_000,
        maxRetries: 0,
      });
      const out = await provider.search("core web vitals lcp optimization guidance", {
        topic: "general",
        searchDepth: "basic",
        maxResults: 2,
      });
      smokeResults.tavily = {
        configured: true,
        attempted: true,
        ok: true,
        latencyMs: Date.now() - t0,
        sourceCount: out.sources.length,
        estimatedCostMicroUsd: out.estimatedCostMicroUsd,
        allUntrustedExternal: out.sources.every((s) => s.taint === "untrusted_external"),
      };
    } catch (err) {
      smokeResults.tavily = {
        configured: true,
        attempted: true,
        ok: false,
        latencyMs: Date.now() - t0,
        error: scrubSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 200),
      };
    }
  }

  // 3. Strictly 1 Gemini System 2 call if configured
  if (geminiKey) {
    smokeResults.gemini.attempted = true;
    const t0 = Date.now();
    try {
      const provider = ocpHost.createGeminiSystem2Provider({
        apiKey: geminiKey,
        model: geminiModel,
        baseUrl: process.env.GEMINI_API_BASE_URL?.trim() || undefined,
        timeoutMs: 25_000,
        maxRetries: 0,
      });
      const out = await provider.analyze({
        orgId: "org_smoke",
        investigationId: "inv_smoke_1",
        investigation: {
          id: "inv_smoke_1",
          title: "Synthetic smoke test investigation",
          summary: "Sparse sample; verify restraint.",
        },
        businessContext: null,
        blueprintSummary: null,
        researchSources: [],
        researchRecordIds: [],
        dataLimitations: ["low_sample"],
      });
      smokeResults.gemini = {
        configured: true,
        attempted: true,
        ok: true,
        latencyMs: Date.now() - t0,
        tokensIn: out.tokensIn,
        tokensOut: out.tokensOut,
        estimatedCostMicroUsd: out.estimatedCostMicroUsd,
        outcome: out.result.outcomeKind,
        model: out.result.model,
      };
    } catch (err) {
      smokeResults.gemini = {
        configured: true,
        attempted: true,
        ok: false,
        latencyMs: Date.now() - t0,
        error: scrubSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 200),
      };
    }
  }

  return smokeResults;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const secrets = [
    process.env.JEV_API_KEY,
    process.env.TAVILY_API_KEY,
    process.env.GEMINI_API_KEY,
  ].filter(Boolean);

  const hostDistUrl = pathToFileURL(resolve(repoRoot, "packages/ocp-host/dist/index.js")).href;
  const ocpHost = await import(hostDistUrl);

  if (opts.mode === "real" && opts.smoke) {
    const smoke = await runRealSmoke(ocpHost, secrets);
    console.log(JSON.stringify({ mode: "real", smoke: true, providers: smoke }, null, 2));
    return;
  }

  const simDistUrl = pathToFileURL(resolve(repoRoot, "packages/ocp-host/dist/simulation/runner.js")).href;
  const { runSimulationCampaign } = await import(simDistUrl);

  const providers = {};
  if (opts.mode === "real") {
    if (process.env.JEV_API_KEY || process.env.JEV_API_URL) {
      providers.system1 = ocpHost.createJevSystem1Provider({
        apiKey: process.env.JEV_API_KEY?.trim() || undefined,
        apiUrl: process.env.JEV_API_URL?.trim() || undefined,
        model: process.env.JEV_MODEL?.trim() || undefined,
      });
    }
    if (process.env.TAVILY_API_KEY) {
      providers.research = ocpHost.toResearchProviderRef(
        ocpHost.createTavilyResearchProvider({
          apiKey: process.env.TAVILY_API_KEY.trim(),
        }),
      );
    }
    if (process.env.GEMINI_API_KEY) {
      providers.system2 = ocpHost.createGeminiSystem2Provider({
        apiKey: process.env.GEMINI_API_KEY.trim(),
        model: process.env.GEMINI_SYSTEM2_MODEL?.trim() || undefined,
        baseUrl: process.env.GEMINI_API_BASE_URL?.trim() || undefined,
      });
    }
  }

  const result = await runSimulationCampaign({
    mode: opts.mode,
    smoke: opts.smoke,
    maxCallsPerProvider: opts.maxCallsPerProvider,
    maxCallsGlobal: opts.maxCallsGlobal,
    maxCostUsd: opts.maxCostUsd,
    includeFullLoop: opts.fullLoop ? true : undefined,
    split: opts.split,
    providers,
  });

  console.log(
    JSON.stringify(
      {
        mode: opts.mode,
        split: opts.split,
        fullLoop: opts.fullLoop,
        globalCalls: result.globalCalls,
        providerUsage: result.providerUsage,
        metrics: result.metrics,
        heldOutMetrics: result.heldOutMetrics,
        ambiguousMetrics: result.ambiguousMetrics,
        adversarial: {
          total: result.adversarial.total,
          passed: result.adversarial.passed,
          securityViolations: result.adversarial.securityViolations,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  const secrets = [
    process.env.JEV_API_KEY,
    process.env.TAVILY_API_KEY,
    process.env.GEMINI_API_KEY,
  ].filter(Boolean);
  const safe = scrubSecrets(err instanceof Error ? err.message : String(err), secrets);
  console.error("[ocp:simulation] FAILED:", safe);
  process.exit(1);
});
