import { describe, expect, it } from "vitest";
import {
  businesses,
  createDb,
  memberships,
  ocpExperimentExposures,
  ocpInvestigations,
  organisations,
} from "@tavelle/db";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "phase678-test-secret-with-at-least-32-chars",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

function cookiePairFromResponse(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  if (raw.length > 0) {
    return raw.map((c) => c.split(";")[0]).join("; ");
  }
  const single = res.headers.get("set-cookie");
  return single ? single.split(";")[0]! : "";
}

async function signUpSessionCookie(
  env: Env,
  email: string,
  name: string,
  password = "SyntheticPassword!99",
): Promise<{ cookie: string; userId: string }> {
  const res = await app.fetch(
    new Request("https://tavelle.example.com/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://tavelle.example.com",
      },
      body: JSON.stringify({ email, name, password }),
    }),
    env,
    dummyCtx,
  );
  if (res.status !== 200) {
    throw new Error(`signUp failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { user: { id: string } };
  return { cookie: cookiePairFromResponse(res), userId: data.user.id };
}

describe("OCP Phases 06-08: Research, System 2, Decisions, Execution, Rollback, Experiments, Evaluations, Knowledge & Provider Policy", () => {
  it("runs migration 0042 (all 10 tables) and verifies full E2E lifecycle, RBAC, non-secret provider policy, and multi-tenant isolation", async () => {
    const { sqlite, d1, appliedMigrations } = createMigratedTestDb();
    try {
      expect(appliedMigrations.some((m) => m.includes("0042_ocp_phase6_7_8"))).toBe(true);

      const tableRows = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ocp_%'")
        .all() as Array<{ name: string }>;
      const tableNames = new Set(tableRows.map((r) => r.name));
      for (const expected of [
        "ocp_research_cache",
        "ocp_research_records",
        "ocp_system2_runs",
        "ocp_decisions",
        "ocp_decision_executions",
        "ocp_experiments",
        "ocp_experiment_exposures",
        "ocp_outcome_evaluations",
        "ocp_business_knowledge",
        "ocp_provider_configs",
      ]) {
        expect(tableNames.has(expected), `Missing table ${expected}`).toBe(true);
      }

      const env = makeEnv(d1);
      const db = createDb(d1);
      const now = new Date();

      const ownerA = await signUpSessionCookie(env, "owner.a@p678.test", "Owner A");
      const viewerA = await signUpSessionCookie(env, "viewer.a@p678.test", "Viewer A");
      const ownerB = await signUpSessionCookie(env, "owner.b@p678.test", "Owner B");

      const orgA = "org_p678_a";
      const bizA1 = "biz_p678_a1";
      const bizA2 = "biz_p678_a2";
      const orgB = "org_p678_b";
      const bizB1 = "biz_p678_b1";

      await db.insert(organisations).values([
        { id: orgA, name: "Org P678 A", slug: "org-p678-a", status: "active", createdAt: now, updatedAt: now },
        { id: orgB, name: "Org P678 B", slug: "org-p678-b", status: "active", createdAt: now, updatedAt: now },
      ]);
      await db.insert(memberships).values([
        { id: "mem_p678_oa", orgId: orgA, userId: ownerA.userId, role: "owner", status: "active", createdAt: now },
        { id: "mem_p678_va", orgId: orgA, userId: viewerA.userId, role: "viewer", status: "active", createdAt: now },
        { id: "mem_p678_ob", orgId: orgB, userId: ownerB.userId, role: "owner", status: "active", createdAt: now },
      ]);
      await db.insert(businesses).values([
        { id: bizA1, orgId: orgA, name: "Alpha Main", slug: "alpha-main", status: "active", kind: "service", createdAt: now, updatedAt: now },
        { id: bizA2, orgId: orgA, name: "Alpha Sibling", slug: "alpha-sibling", status: "active", kind: "service", createdAt: now, updatedAt: now },
        { id: bizB1, orgId: orgB, name: "Beta Private", slug: "beta-private", status: "active", kind: "service", createdAt: now, updatedAt: now },
      ]);

      // Seed an investigation for Phase 06 research & System 2 routes
      const invId = "inv_p678_a1";
      await db.insert(ocpInvestigations).values({
        id: invId,
        orgId: orgA,
        triggeringSignalId: null,
        groupId: null,
        status: "ready_for_system2",
        priorityScore: 82,
        title: "Form abandonment spike on /contact",
        summary: "Inquiry form drop-off exceeded 70% across 65 starts.",
        affectedBusinessIdsJson: JSON.stringify([bizA1]),
        affectedWebsiteIdsJson: JSON.stringify([]),
        supportingMetricsJson: JSON.stringify([]),
        observationPeriodJson: JSON.stringify({
          from: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
          to: now.toISOString(),
          windowDays: 30,
          cadence: "statistical_performance",
        }),
        relevantBlueprintContentJson: JSON.stringify({
          routes: ["/contact"],
          offers: [],
          permittedChangeTargetIds: [],
          blueprintHash: null,
          coverageLevel: "partial",
        }),
        relevantBusinessObjectivesJson: JSON.stringify(["Increase qualified inquiries"]),
        dataLimitationsJson: JSON.stringify(["partial_coverage"]),
        relatedFindingIdsJson: "[]",
        suggestedQuestionsJson: JSON.stringify(["Which form field correlates with abandonment?"]),
        externalResearchUseful: true,
        externalResearchTopicsJson: JSON.stringify(["form usability"]),
        recommendedSystem2Provider: "gemini",
        system1Classification: "commercial_risk",
        createdAt: now,
        updatedAt: now,
      });

      const ownerACookie = `${ownerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA1}`;
      const viewerACookie = `${viewerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA1}`;
      const ownerBCookie = `${ownerB.cookie}; ${ACTIVE_ORG_COOKIE}=${orgB}; ${ACTIVE_BUSINESS_COOKIE}=${bizB1}`;

      // 1. Phase 06: Research (unconfigured provider degrades gracefully) + RBAC
      const viewerResearch = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/investigations/${invId}/research`, {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({ query: "form abandonment optimization" }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerResearch.status).toBe(403);

      const researchRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/investigations/${invId}/research`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ query: "form abandonment optimization", topic: "general" }),
        }),
        env,
        dummyCtx,
      );
      expect(researchRes.status).toBe(200);
      const researchJson = (await researchRes.json()) as { skipped: boolean; reason?: string };
      expect(researchJson.skipped).toBe(true);
      expect(researchJson.reason).toBe("provider_not_configured");

      // 2. Phase 06: System 2 reason (deterministic fallback when unconfigured) + RBAC
      const viewerReason = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/investigations/${invId}/reason`, {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect(viewerReason.status).toBe(403);

      const reasonRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/investigations/${invId}/reason`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect(reasonRes.status, await reasonRes.clone().text()).toBe(200);
      const reasonJson = (await reasonRes.json()) as {
        ok: boolean;
        source: string;
        result: { outcomeKind: string; provider: string };
      };
      expect(reasonJson.ok).toBe(true);
      expect(reasonJson.source).toBe("fallback");
      expect(reasonJson.result.provider).toBe("deterministic_fallback");
      expect(reasonJson.result.outcomeKind).toBe("request_more_evidence");

      const runsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/system2-runs?investigationId=${invId}`, {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(runsRes.status).toBe(200);
      expect(((await runsRes.json()) as { runs: unknown[] }).runs.length).toBe(1);

      // 3. Phase 07: Decision create -> submit_review -> approve -> edit invalidates -> re-approve -> execute dry_run -> idempotent replay -> rollback
      const decisionPayload = {
        businessId: bizA1,
        environmentId: null,
        investigationId: invId,
        system2RunId: null,
        title: "Simplify contact form CTA",
        summary: "Shorten form label and test clarity.",
        actionType: "cta_update",
        targetId: "contact-cta",
        proposedPayload: { label: "Request quote" },
        executionScope: "production:/contact",
        requiredPermissions: ["content:publish"],
        evidenceCitations: [invId],
        hypothesis: "Shorter CTA reduces form friction.",
        expectedBenefit: "Higher submission completion.",
        uncertainty: "Moderate uncertainty without randomized split.",
        potentialDrawbacks: ["Potential drop in inquiry qualification."],
        baselineMetrics: { conversionRatePct: 3.1 },
        successMetrics: ["conversionRatePct"],
        guardrailMetrics: ["errorRatePct"],
        rollbackPolicy: {
          strategy: "Restore previous CTA label from snapshot.",
          autoRollbackEnabled: false,
          maxErrorRateIncreasePct: null,
          maxConversionDropPct: null,
          maxLcpIncreaseMs: null,
          releaseBoundary: null,
        },
        scheduledFor: null,
      };

      const viewerCreateDec = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions", {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify(decisionPayload),
        }),
        env,
        dummyCtx,
      );
      expect(viewerCreateDec.status).toBe(403);

      const createDecRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify(decisionPayload),
        }),
        env,
        dummyCtx,
      );
      expect(createDecRes.status, await createDecRes.clone().text()).toBe(201);
      const decId = ((await createDecRes.json()) as { decision: { id: string } }).decision.id;

      // submit_review
      const submitRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/action`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "submit_review" }),
        }),
        env,
        dummyCtx,
      );
      expect(submitRes.status).toBe(200);

      // approve
      const approveRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/action`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "approve" }),
        }),
        env,
        dummyCtx,
      );
      expect(approveRes.status).toBe(200);
      expect(((await approveRes.json()) as { decision: { status: string } }).decision.status).toBe("approved");

      // edit invalidates approval
      const patchRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}`, {
          method: "PATCH",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ proposedPayload: { label: "Get instant quote" } }),
        }),
        env,
        dummyCtx,
      );
      expect(patchRes.status).toBe(200);
      const patchedDec = ((await patchRes.json()) as { decision: { status: string; approvedRevisionHash: string | null } }).decision;
      expect(patchedDec.status).toBe("awaiting_review");
      expect(patchedDec.approvedRevisionHash).toBeNull();

      // re-approve
      const reApproveRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/action`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "approve" }),
        }),
        env,
        dummyCtx,
      );
      expect(reApproveRes.status).toBe(200);

      // execute (dry_run)
      const execRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/execute`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ idempotencyKey: "idem_p678_dryrun_1", mode: "dry_run" }),
        }),
        env,
        dummyCtx,
      );
      expect(execRes.status, await execRes.clone().text()).toBe(200);
      const execJson = (await execRes.json()) as {
        ok: boolean;
        replayed: boolean;
        receipt: { id: string; status: string };
        decision: { status: string };
      };
      expect(execJson.ok).toBe(true);
      expect(execJson.replayed).toBe(false);
      expect(execJson.decision.status).toBe("completed");
      expect(execJson.receipt.status).toBe("completed");

      // idempotent replay
      const replayRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/execute`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ idempotencyKey: "idem_p678_dryrun_1", mode: "dry_run" }),
        }),
        env,
        dummyCtx,
      );
      expect(replayRes.status).toBe(200);
      const replayJson = (await replayRes.json()) as { replayed: boolean; receipt: { id: string } };
      expect(replayJson.replayed).toBe(true);
      expect(replayJson.receipt.id).toBe(execJson.receipt.id);

      // rollback
      const rollbackRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/decisions/${decId}/rollback`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ executionId: execJson.receipt.id, reason: "E2E rollback verification" }),
        }),
        env,
        dummyCtx,
      );
      expect(rollbackRes.status, await rollbackRes.clone().text()).toBe(200);
      expect(((await rollbackRes.json()) as { decision: { status: string } }).decision.status).toBe("rolled_back");

      // 4. Phase 08: Experiments -> analyze (SRM & mSPRT)
      const createExpRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/experiments", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: bizA1,
            environmentId: null,
            decisionId: decId,
            name: "CTA Clarity Test",
            hypothesis: "Instant quote lifts conversion",
            controlVariant: "control",
            treatmentVariants: ["treatment"],
            allocation: { control: 50, treatment: 50 },
            primaryMetric: "conversionRatePct",
            guardrailMetrics: ["errorRatePct"],
            minSamplePerVariant: 20,
            minDurationDays: 7,
            evaluationWindowDays: 14,
            alpha: 0.05,
            baselineMetrics: {},
          }),
        }),
        env,
        dummyCtx,
      );
      expect(createExpRes.status, await createExpRes.clone().text()).toBe(201);
      const expId = ((await createExpRes.json()) as { experiment: { id: string } }).experiment.id;

      // Seed skewed exposures to verify SRM detection end-to-end
      const exposureRows = [];
      for (let i = 0; i < 60; i++) {
        exposureRows.push({
          id: `exp_c_${i}`,
          orgId: orgA,
          experimentId: expId,
          sessionKey: `sess_c_${i}`,
          variant: "control",
          converted: i < 4,
          exposedAt: now,
          convertedAt: i < 4 ? now : null,
        });
      }
      for (let i = 0; i < 15; i++) {
        exposureRows.push({
          id: `exp_t_${i}`,
          orgId: orgA,
          experimentId: expId,
          sessionKey: `sess_t_${i}`,
          variant: "treatment",
          converted: i < 4,
          exposedAt: now,
          convertedAt: i < 4 ? now : null,
        });
      }
      await db.insert(ocpExperimentExposures).values(exposureRows);

      const analyzeRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/experiments/${expId}/analyze`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect(analyzeRes.status).toBe(200);
      const analyzeJson = (await analyzeRes.json()) as {
        stats: { srmPassed: boolean; verdict: string };
      };
      expect(analyzeJson.stats.srmPassed).toBe(false);
      expect(analyzeJson.stats.verdict).toBe("srm_invalid");

      // 5. Phase 08: Evaluations POST/GET
      const evalRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/evaluations", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            decisionId: decId,
            businessId: bizA1,
            windowDays: 14,
            beforeMetrics: { conversionRatePct: 3.1 },
            afterMetrics: { conversionRatePct: 4.5 },
            primaryMetricKey: "conversionRatePct",
            delayedOutcomesPending: true,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(evalRes.status, await evalRes.clone().text()).toBe(201);
      const evalJson = (await evalRes.json()) as {
        evaluation: { causalStrength: string; verdict: string; delayedOutcomesPending: boolean };
      };
      expect(evalJson.evaluation.causalStrength).toBe("observational_correlational");
      expect(evalJson.evaluation.verdict).toBe("insufficient_evidence");
      expect(evalJson.evaluation.delayedOutcomesPending).toBe(true);

      const listEvalsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/evaluations?decisionId=${decId}`, {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(listEvalsRes.status).toBe(200);
      expect(((await listEvalsRes.json()) as { evaluations: unknown[] }).evaluations.length).toBe(1);

      // 6. Phase 08: Knowledge POST/GET + supersede + cross-business isolation
      const kCreateRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/knowledge", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: bizA1,
            scope: "business",
            epistemicStatus: "tentative_learning",
            title: "Alpha Main private insight",
            summary: "Private finding for bizA1 only",
            evidenceQuality: "moderate",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(kCreateRes.status).toBe(201);
      const kId = ((await kCreateRes.json()) as { entry: { id: string } }).entry.id;

      // Cross-business isolation: bizA2 must NOT see bizA1's private knowledge
      const siblingKnowledgeRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/knowledge?businessId=${bizA2}`, {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(siblingKnowledgeRes.status).toBe(200);
      expect(((await siblingKnowledgeRes.json()) as { knowledge: unknown[] }).knowledge).toHaveLength(0);

      // Supersede knowledge
      const supersedeRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/knowledge/${kId}/supersede`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: bizA1,
            scope: "business",
            epistemicStatus: "verified_learning",
            title: "Alpha Main updated verified insight",
            summary: "Confirmed after follow-up review",
            evidenceQuality: "strong",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(supersedeRes.status).toBe(200);
      const supJson = (await supersedeRes.json()) as {
        superseded: { epistemicStatus: string };
        replacement: { epistemicStatus: string };
      };
      expect(supJson.superseded.epistemicStatus).toBe("superseded");
      expect(supJson.replacement.epistemicStatus).toBe("verified_learning");

      // 7. Provider config GET/PUT (ZERO secrets + .strict() rejects apiKey with 400)
      const getProvRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/providers/config", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(getProvRes.status).toBe(200);
      const getProvText = await getProvRes.text();
      expect(getProvText.toLowerCase()).not.toContain("apikey");
      expect(getProvText.toLowerCase()).not.toContain("secret");

      const rejectSecretRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/providers/config", {
          method: "PUT",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "gemini",
            mode: "mock",
            model: "gemini-2.5-flash",
            dailyCallLimit: 10,
            dailyTokenLimit: 50000,
            dailyCostMicroUsdLimit: 100000,
            timeoutMs: 15000,
            cacheTtlMinutes: 360,
            apiKey: "should-be-rejected",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(rejectSecretRes.status).toBe(400);

      const viewerPutProv = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/providers/config", {
          method: "PUT",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "gemini",
            mode: "mock",
            model: "gemini-2.5-flash",
            dailyCallLimit: 10,
            dailyTokenLimit: 50000,
            dailyCostMicroUsdLimit: 100000,
            timeoutMs: 15000,
            cacheTtlMinutes: 360,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerPutProv.status).toBe(403);

      const putProvRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/providers/config", {
          method: "PUT",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "gemini",
            mode: "mock",
            model: "gemini-2.5-flash",
            dailyCallLimit: 10,
            dailyTokenLimit: 50000,
            dailyCostMicroUsdLimit: 100000,
            timeoutMs: 15000,
            cacheTtlMinutes: 360,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(putProvRes.status).toBe(200);

      // 8. Org B isolation (sees ZERO Org A records)
      const orgBDecisions = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { decisions: unknown[] };
      expect(orgBDecisions.decisions).toHaveLength(0);

      const orgBExperiments = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/experiments", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { experiments: unknown[] };
      expect(orgBExperiments.experiments).toHaveLength(0);

      const orgBEvaluations = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/evaluations", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { evaluations: unknown[] };
      expect(orgBEvaluations.evaluations).toHaveLength(0);

      const orgBKnowledge = (await (await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/knowledge?businessId=${bizB1}`, { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { knowledge: unknown[] };
      expect(orgBKnowledge.knowledge).toHaveLength(0);

      const orgBRuns = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/system2-runs", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { runs: unknown[] };
      expect(orgBRuns.runs).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });
});
