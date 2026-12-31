import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJsonStringify,
  computeBlueprintHash,
  createSiteBlueprint,
  extractNextAppBlueprint,
} from "./blueprint.js";
import { sendOcpHandshakeFromManifest } from "./handshake.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("@hyperlynx/ocp-web/blueprint (Node-only build-time module)", () => {
  it("produces deterministic canonical JSON and identical SHA-256 hashes across extractedAt timestamps", () => {
    expect(canonicalJsonStringify({ b: 2, a: undefined, c: [1, undefined, { z: 1, y: 2 }] })).toBe(
      '{"b":2,"c":[1,null,{"y":2,"z":1}]}',
    );

    const bp1 = createSiteBlueprint({
      appId: "synthetic-demo",
      appVersion: "1.0.0",
      environment: "production",
      generator: {
        mode: "programmatic",
        framework: "astro",
        extractedAt: "2026-01-01T00:00:00.000Z",
      },
      pages: [
        {
          path: "/pricing",
          title: "Pricing",
          headings: ["Simple Pricing"],
          wordCount: 42,
          sections: [
            {
              id: "hero",
              order: 0,
              interactions: [{ id: "cta_buy", kind: "cta", label: "Buy now" }],
            },
          ],
        },
        {
          path: "/",
          title: "Home",
          headings: ["Welcome"],
          wordCount: 120,
        },
      ],
      permittedChangeTargets: [
        {
          id: "home-headline",
          kind: "headline",
          routePath: "/",
          sectionId: "hero",
          requiresHumanApproval: false,
        },
      ],
    });

    const bp2 = createSiteBlueprint({
      appId: "synthetic-demo",
      appVersion: "1.0.0",
      environment: "production",
      generator: {
        mode: "programmatic",
        framework: "astro",
        extractedAt: "2026-12-31T23:59:59.999Z",
      },
      pages: [
        {
          path: "/",
          title: "Home",
          headings: ["Welcome"],
          wordCount: 120,
        },
        {
          path: "/pricing",
          title: "Pricing",
          headings: ["Simple Pricing"],
          wordCount: 42,
          sections: [
            {
              id: "hero",
              order: 0,
              interactions: [{ id: "cta_buy", kind: "cta", label: "Buy now" }],
            },
          ],
        },
      ],
      permittedChangeTargets: [
        {
          id: "home-headline",
          kind: "headline",
          routePath: "/",
          sectionId: "hero",
          requiresHumanApproval: true,
        },
      ],
    });

    expect(bp1.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(bp1.contentHash).toBe(bp2.contentHash);
    expect(bp1.contentHash).toBe(computeBlueprintHash(bp1 as unknown as Record<string, unknown>));
    // Forced human approval gate
    expect(bp1.permittedChangeTargets[0]?.requiresHumanApproval).toBe(true);
    // Deterministic page ordering
    expect(bp1.pages.map((p) => p.path)).toEqual(["/", "/pricing"]);
    expect(bp1.pages[1]?.sections[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("extracts a Next.js App Router fixture with route groups, dynamic routes, markers, safe form fields, and config merge", async () => {
    const rootDir = await makeTempDir("ocp-next-bp-");
    await mkdir(join(rootDir, "src/app/(marketing)"), { recursive: true });
    await mkdir(join(rootDir, "src/app/blog/[slug]"), { recursive: true });
    await mkdir(join(rootDir, "src/app/api/health"), { recursive: true });
    await mkdir(join(rootDir, "src/app/_internal"), { recursive: true });
    await mkdir(join(rootDir, "src/components"), { recursive: true });
    await mkdir(join(rootDir, "public"), { recursive: true });

    await writeFile(
      join(rootDir, "hyperlynx.manifest.json"),
      JSON.stringify({
        manifestVersion: "1",
        appId: "demo-next-site",
        name: "Demo Next Site",
        appVersion: "2.3.4",
        privacy: { consentMode: "explicit_opt_in" },
      }),
      "utf8",
    );

    await writeFile(
      join(rootDir, "ocp.blueprint.config.json"),
      JSON.stringify({
        funnels: [
          {
            id: "lead-funnel",
            name: "Lead Capture",
            primary: true,
            steps: [
              { id: "land", label: "Land on Home", match: { kind: "page_view", value: "/" } },
              {
                id: "submit",
                label: "Submit Lead",
                match: { kind: "form_submit_attempt", value: "contact-form" },
              },
            ],
          },
        ],
        offers: [
          { id: "audit", name: "UX Audit", kind: "service", routePath: "/" },
        ],
        permittedChangeTargets: [
          {
            id: "cta-primary",
            kind: "cta_label",
            routePath: "/",
            sectionId: "hero",
            requiresHumanApproval: false,
          },
        ],
        experiments: [
          { id: "hero-test", name: "Hero Copy", variants: ["control", "b"] },
        ],
        technical: { locale: "en-AU" },
      }),
      "utf8",
    );

    await writeFile(join(rootDir, "src/app/sitemap.ts"), "export default function sitemap() { return []; }\n", "utf8");
    await writeFile(join(rootDir, "public/robots.txt"), "User-agent: *\nAllow: /\n", "utf8");

    await writeFile(
      join(rootDir, "src/components/LeadForm.tsx"),
      `
export function LeadForm() {
  return (
    <form data-ocp-form="contact-form">
      <input name="email" type="email" value="SECRET_VALUE_MUST_NOT_LEAK" />
      <input data-ocp-field="company_name" name="ignored" value="TOP_SECRET_CORP" />
      <input name="bad value with spaces" value="nope" />
      <button type="submit" data-ocp-cta="submit-lead" data-ocp-intent="quote_request">Send</button>
    </form>
  );
}
`,
      "utf8",
    );

    await writeFile(
      join(rootDir, "src/app/(marketing)/page.tsx"),
      `
import { LeadForm } from "@/components/LeadForm";

export const metadata = {
  title: "Demo Home",
  description: "Fast web engineering studio.",
  openGraph: { title: "Demo Home" },
  alternates: { canonical: "/" },
};

export default function HomePage() {
  return (
    <main>
      <script type="application/ld+json">{"@type":"Organization"}</script>
      <nav data-ocp-nav="header-nav"><a href="/blog/hello">Blog</a></nav>
      <section data-ocp-section="hero">
        <h1>Build Faster Websites</h1>
        <h2>Measurable Growth</h2>
        <a href="/book" data-ocp-cta="hero-cta" data-ocp-intent="booking_click">Book a call</a>
        <video data-ocp-media="intro-video" />
      </section>
      <LeadForm />
    </main>
  );
}
`,
      "utf8",
    );

    await writeFile(
      join(rootDir, "src/app/blog/[slug]/page.tsx"),
      `
export const revalidate = 3600;
export async function generateStaticParams() { return [{ slug: "hello" }]; }
export const metadata = { title: "Blog Post" };
export default function BlogPost() {
  return <article><h1>Article Heading</h1><p>Some helpful words for counting.</p></article>;
}
`,
      "utf8",
    );

    // Must be skipped
    await writeFile(join(rootDir, "src/app/api/health/page.tsx"), "export default function Api() { return null; }\n", "utf8");
    await writeFile(join(rootDir, "src/app/_internal/page.tsx"), "export default function Priv() { return null; }\n", "utf8");

    const outputPath = join(rootDir, ".ocp/blueprint.json");
    const bp1 = await extractNextAppBlueprint({
      rootDir,
      environment: "staging",
      gitSha: "abc1234",
      outputPath,
    });
    const bp2 = await extractNextAppBlueprint({
      rootDir,
      environment: "staging",
      gitSha: "abc1234",
    });

    expect(bp1.contentHash).toBe(bp2.contentHash);
    expect(bp1.appId).toBe("demo-next-site");
    expect(bp1.appVersion).toBe("2.3.4");
    expect(bp1.technical.sitemapPresent).toBe(true);
    expect(bp1.technical.robotsPresent).toBe(true);
    expect(bp1.technical.consentMode).toBe("explicit_opt_in");
    expect(bp1.technical.locale).toBe("en-AU");
    expect(bp1.generator.mode).toBe("hybrid");

    // Skipped api/ and _internal/
    expect(bp1.pages.map((p) => p.path)).toEqual(["/", "/blog/[slug]"]);

    const home = bp1.pages.find((p) => p.path === "/")!;
    expect(home.title).toBe("Demo Home");
    expect(home.technicalMeta.description).toBe("Fast web engineering studio.");
    expect(home.technicalMeta.hasOpenGraph).toBe(true);
    expect(home.technicalMeta.hasStructuredData).toBe(true);
    expect(home.technicalMeta.canonicalPath).toBe("/");
    expect(home.technicalMeta.renderingMode).toBe("ssg");
    expect(home.headings).toEqual(["Build Faster Websites", "Measurable Growth"]);
    expect(home.wordCount).toBeGreaterThan(0);
    expect(home.sections.map((s) => s.id)).toContain("hero");

    const formInteraction = home.interactions.find((i) => i.kind === "form" && i.id === "contact-form");
    expect(formInteraction?.fieldNames).toEqual(["company_name", "email"]);

    const rawJson = JSON.stringify(bp1);
    expect(rawJson).not.toContain("SECRET_VALUE_MUST_NOT_LEAK");
    expect(rawJson).not.toContain("TOP_SECRET_CORP");
    expect(rawJson).not.toContain("bad value with spaces");

    const blog = bp1.pages.find((p) => p.path === "/blog/[slug]")!;
    expect(blog.routePattern).toBe("/blog/[slug]");
    expect(blog.technicalMeta.isDynamic).toBe(true);
    expect(blog.technicalMeta.renderingMode).toBe("isr");
    expect(blog.technicalMeta.revalidateSeconds).toBe(3600);

    // Human approval forced true even though config passed false
    expect(bp1.permittedChangeTargets[0]?.requiresHumanApproval).toBe(true);
    expect(bp1.funnels).toHaveLength(1);
    expect(bp1.offers).toHaveLength(1);
    expect(bp1.experiments).toHaveLength(1);

    // Output file written
    const written = JSON.parse(await readFile(outputPath, "utf8")) as { contentHash: string };
    expect(written.contentHash).toBe(bp1.contentHash);
  });

  it("performs hash-first handshake: uploads full blueprint with fresh nonce when host returns needed", async () => {
    const rootDir = await makeTempDir("ocp-hs-needed-");
    const manifestPath = join(rootDir, "hyperlynx.manifest.json");
    const blueprintPath = join(rootDir, ".ocp/blueprint.json");
    await mkdir(join(rootDir, ".ocp"), { recursive: true });

    const blueprint = createSiteBlueprint({
      appId: "demo-hs",
      appVersion: "1.0.0",
      pages: [{ path: "/", title: "Home" }],
    });
    await writeFile(
      manifestPath,
      JSON.stringify({
        manifestVersion: "1",
        appId: "demo-hs",
        name: "Demo HS",
        appVersion: "1.0.0",
        origin: "https://demo-hs.example.com",
        capabilities: ["observability.traffic"],
      }),
      "utf8",
    );
    await writeFile(blueprintPath, JSON.stringify(blueprint), "utf8");

    const captured: Array<{ body: Record<string, unknown>; nonce: string | null; sig: string | null }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      captured.push({
        body,
        nonce: headers.get("x-tavelle-nonce"),
        sig: headers.get("x-tavelle-signature"),
      });
      if (captured.length === 1) {
        return new Response(
          JSON.stringify({
            ok: true,
            environmentId: "env_1",
            siteKey: "ocp_site_1",
            ingestEnabled: true,
            blueprintStatus: "needed",
            blueprintHash: blueprint.contentHash,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          environmentId: "env_1",
          siteKey: "ocp_site_1",
          ingestEnabled: true,
          blueprintStatus: "stored",
          blueprintId: "bp_123",
          blueprintHash: blueprint.contentHash,
        }),
        { status: 200 },
      );
    });

    const result = await sendOcpHandshakeFromManifest({
      manifestPath,
      handshakeUrl: "https://host.example.com/api/ocp/v1/handshake",
      connectorSecret: "secret_123",
      fetchImpl: fetchMock as typeof fetch,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blueprintStatus).toBe("stored");
      expect(result.blueprintId).toBe("bp_123");
      expect(result.blueprintUploadAttempted).toBe(true);
    }
    expect(captured).toHaveLength(2);
    // Request 1: hash-only (NO full blueprint)
    expect(captured[0]?.body.blueprintHash).toBe(blueprint.contentHash);
    expect(captured[0]?.body.blueprint).toBeUndefined();
    expect(captured[0]?.body.sdkVersion).toBe("0.4.0");
    // Request 2: hash + full blueprint with a FRESH nonce
    expect(captured[1]?.body.blueprintHash).toBe(blueprint.contentHash);
    expect(captured[1]?.body.blueprint).toBeDefined();
    expect(captured[0]?.nonce).toBeTruthy();
    expect(captured[1]?.nonce).toBeTruthy();
    expect(captured[0]?.nonce).not.toBe(captured[1]?.nonce);
    expect(captured[0]?.sig).not.toBe(captured[1]?.sig);
  });

  it("performs single hash-only handshake when host responds unchanged", async () => {
    const rootDir = await makeTempDir("ocp-hs-unchanged-");
    const manifestPath = join(rootDir, "hyperlynx.manifest.json");
    const blueprintPath = join(rootDir, ".ocp/blueprint.json");
    await mkdir(join(rootDir, ".ocp"), { recursive: true });

    const blueprint = createSiteBlueprint({
      appId: "demo-hs",
      appVersion: "1.0.0",
      pages: [{ path: "/", title: "Home" }],
    });
    await writeFile(
      manifestPath,
      JSON.stringify({
        manifestVersion: "1",
        appId: "demo-hs",
        name: "Demo HS",
        appVersion: "1.0.0",
        origin: "https://demo-hs.example.com",
      }),
      "utf8",
    );
    await writeFile(blueprintPath, JSON.stringify(blueprint), "utf8");

    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          ok: true,
          environmentId: "env_1",
          siteKey: "ocp_site_1",
          ingestEnabled: true,
          blueprintStatus: "unchanged",
          blueprintId: "bp_existing",
          blueprintHash: blueprint.contentHash,
        }),
        { status: 200 },
      );
    });

    const result = await sendOcpHandshakeFromManifest({
      manifestPath,
      handshakeUrl: "https://host.example.com/api/ocp/v1/handshake",
      connectorSecret: "secret_123",
      fetchImpl: fetchMock as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blueprintStatus).toBe("unchanged");
      expect(result.blueprintUploadAttempted).toBe(false);
    }
  });
});
