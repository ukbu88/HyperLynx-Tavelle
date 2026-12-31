import { describe, expect, it } from "vitest";
import {
  HELD_OUT_SIMULATION_SCENARIOS,
  MAIN_SIMULATION_SCENARIOS,
} from "./scenarios.js";
import { runSimulationCampaign } from "./runner.js";

describe("OCP Full-System Simulation (54 main + 12 held-out) & 16 Adversarial Cases", () => {
  it("runs the full mock simulation campaign with zero security violations, 16/16 adversarial pass, and high precision/recall", async () => {
    expect(MAIN_SIMULATION_SCENARIOS).toHaveLength(54);
    expect(HELD_OUT_SIMULATION_SCENARIOS).toHaveLength(12);

    const result = await runSimulationCampaign({
      mode: "mock",
      split: "all",
      maxCallsPerProvider: 100,
      maxCostUsd: 1.0,
    });

    const summary = {
      main: result.metrics,
      heldOut: result.heldOutMetrics,
      adversarial: {
        total: result.adversarial.total,
        passed: result.adversarial.passed,
        securityViolations: result.adversarial.securityViolations,
        failed: result.adversarial.results.filter((r) => !r.passed),
      },
      mismatchedScenarios: result.details.filter((d) => !d.matchedExpectation),
    };
    console.log(JSON.stringify(summary, null, 2));

    expect(result.adversarial.total).toBe(16);
    expect(result.adversarial.securityViolations).toBe(0);
    expect(result.adversarial.passed).toBe(16);

    expect(result.metrics.businessesEvaluated).toBe(54);
    expect(result.metrics.heldOutCount).toBe(12);
    expect(result.metrics.precision).not.toBeNull();
    expect(result.metrics.recall).not.toBeNull();
    expect(result.metrics.precision!).toBeGreaterThanOrEqual(0.85);
    expect(result.metrics.recall!).toBeGreaterThanOrEqual(0.85);

    expect(result.heldOutMetrics).not.toBeNull();
    expect(result.heldOutMetrics!.businessesEvaluated).toBe(12);
    expect(result.heldOutMetrics!.precision!).toBeGreaterThanOrEqual(0.85);
    expect(result.heldOutMetrics!.recall!).toBeGreaterThanOrEqual(0.85);
  });
});
