import { describe, expect, it, vi } from "vitest";
import { detectAiAgentFromHeaders, isStaticAssetPath, reportAiAgentHit } from "./agents.js";

describe("@hyperlynx/ocp-web AI agent detection & reporting", () => {
  it("classifies major AI user fetchers, search crawlers, and training crawlers accurately", () => {
    expect(
      detectAiAgentFromHeaders({
        "user-agent":
          "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
      }),
    ).toMatchObject({
      agentName: "ChatGPT-User",
      agentOperator: "OpenAI",
      agentClass: "ai_user_fetch",
      detectionMethod: "user_agent",
      confidence: "self_declared_ua",
    });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "OAI-SearchBot/1.0; +https://openai.com/searchbot" }),
    ).toMatchObject({ agentName: "OAI-SearchBot", agentClass: "ai_search_crawler" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2)" }),
    ).toMatchObject({ agentName: "GPTBot", agentClass: "ai_training_crawler" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "Claude-User/1.0; +https://anthropic.com" }),
    ).toMatchObject({ agentName: "Claude-User", agentOperator: "Anthropic", agentClass: "ai_user_fetch" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "Claude-SearchBot/1.0" }),
    ).toMatchObject({ agentName: "Claude-SearchBot", agentClass: "ai_search_crawler" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "ClaudeBot/1.0; +claudebot@anthropic.com" }),
    ).toMatchObject({ agentName: "ClaudeBot", agentClass: "ai_training_crawler" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "Perplexity-User/1.0" }),
    ).toMatchObject({ agentName: "Perplexity-User", agentClass: "ai_user_fetch" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "PerplexityBot/1.0; +https://perplexity.ai/bot" }),
    ).toMatchObject({ agentName: "PerplexityBot", agentClass: "ai_search_crawler" });

    expect(
      detectAiAgentFromHeaders({ "user-agent": "Mozilla/5.0 (compatible; Google-Extended)" }),
    ).toMatchObject({ agentName: "Google-Extended", agentOperator: "Google", agentClass: "ai_training_crawler" });
  });

  it("recognises Web Bot Auth Signature-Agent header and ignores ordinary human browsers", () => {
    expect(
      detectAiAgentFromHeaders({
        "signature-agent": '"https://chatgpt.com"',
        "user-agent": "Mozilla/5.0 CustomFetch/1.0",
      }),
    ).toMatchObject({
      agentName: "chatgpt.com",
      agentOperator: "OpenAI",
      detectionMethod: "signature_agent_header",
      confidence: "cryptographic_header_present",
      signatureAgent: "chatgpt.com",
    });

    expect(
      detectAiAgentFromHeaders({
        "signature-agent": 'g="https://agent.bot.goog"',
        "user-agent": "Mozilla/5.0 Chrome/159.0",
      }),
    ).toMatchObject({
      agentName: "agent.bot.goog",
      agentOperator: "Google",
      detectionMethod: "signature_agent_header",
      signatureAgent: "agent.bot.goog",
    });

    expect(
      detectAiAgentFromHeaders({
        "signature-agent": 'sig1="https://chatgpt.com";keyid="k1"',
        "user-agent": "Mozilla/5.0 CustomFetch/1.0",
      }),
    ).toMatchObject({
      agentName: "chatgpt.com",
      agentOperator: "OpenAI",
      signatureAgent: "chatgpt.com",
    });

    expect(
      detectAiAgentFromHeaders({
        "signature-agent": 'agent1="https://bot.duckduckgo.com", agent2="https://example.test"',
        "user-agent": "Mozilla/5.0 CustomFetch/1.0",
      }),
    ).toMatchObject({
      agentName: "bot.duckduckgo.com",
      agentOperator: "DuckDuckGo",
    });

    expect(
      detectAiAgentFromHeaders({
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      }),
    ).toBeNull();
  });

  it("skips static bundles and private routes while allowing discovery files", () => {
    expect(isStaticAssetPath("/_next/static/chunks/app.js")).toBe(true);
    expect(isStaticAssetPath("/images/hero.webp")).toBe(true);
    expect(isStaticAssetPath("/llms.txt")).toBe(false);
    expect(isStaticAssetPath("/llms-full.txt")).toBe(false);
    expect(isStaticAssetPath("/robots.txt")).toBe(false);
    expect(isStaticAssetPath("/sitemap.xml")).toBe(false);
    expect(isStaticAssetPath("/work/ps5-hdmi")).toBe(false);
  });

  it("posts ai_agent_hit batches non-blockingly, skips /track, and swallows offline errors", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("{}", { status: 202 }));

    const skipped = await reportAiAgentHit({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_test_12345678",
      path: "/track/HUS-1001",
      headers: { "user-agent": "ChatGPT-User/1.0" },
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(skipped).toEqual({ detected: null, sent: false });
    expect(fetchMock).not.toHaveBeenCalled();

    const sent = await reportAiAgentHit({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_test_12345678",
      siteKey: "ocp_site_demo",
      environment: "production",
      path: "/llms.txt",
      method: "GET",
      headers: { "user-agent": "Claude-User/1.0" },
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(sent.sent).toBe(true);
    expect(sent.detected?.agentName).toBe("Claude-User");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      events: Array<{ type: string; path: string; agentName: string; isJsRuntime: boolean }>;
    };
    expect(body.events[0]).toMatchObject({
      type: "ai_agent_hit",
      path: "/llms.txt",
      agentName: "Claude-User",
      isJsRuntime: false,
    });

    const offlineFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    const offline = await reportAiAgentHit({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_test_12345678",
      path: "/repair/ipods",
      headers: { "user-agent": "PerplexityBot/1.0" },
      fetchImpl: offlineFetch as typeof fetch,
    });
    expect(offline.detected?.agentName).toBe("PerplexityBot");
    expect(offline.sent).toBe(false);
  });
});
