import { z } from "zod";
import {
  DEVICE_CATEGORY_LABEL,
  REPAIR_OUTCOME_LABEL,
  type DeviceCategory,
  type PrivacyFlag,
  type RepairMediaRole,
  type RepairOutcome,
  type SelectedMedia,
} from "@tavelle/contracts";
import type { Env } from "../../env.js";
import { slugify } from "../../lib/slug.js";
import { resolveCandidateModels, resolveTimeoutMs } from "../intelligence/gemini.js";
import { scanAndRedactSensitiveInfo } from "./privacy.js";

export type RepairForGeneration = {
  id: string;
  deviceCategory: DeviceCategory;
  manufacturer: string;
  model: string;
  reportedFault: string;
  diagnosisAndRepair: string;
  repairOutcome: RepairOutcome;
  technicianNotes: string;
  media: Array<{
    id: string;
    role: RepairMediaRole;
    fileName: string;
    sortOrder: number;
  }>;
};

export type GeneratedDraftContent = {
  slug: string;
  title: string;
  faultDescription: string;
  workSummary: string;
  outcomeSummary: string;
  deviceCategory: DeviceCategory;
  serviceCategories: string[];
  seoTitle: string;
  seoDescription: string;
  searchKeywords: string[];
  selectedMedia: SelectedMedia[];
  privacyFlags: PrivacyFlag[];
  generatedByModel: string;
};

const GeminiDraftSchema = z.object({
  title: z.string().trim().min(3).max(160),
  faultDescription: z.string().trim().min(10).max(3000),
  workSummary: z.string().trim().min(10).max(4000),
  outcomeSummary: z.string().trim().min(5).max(1500),
  serviceCategories: z.array(z.string().trim().min(1).max(60)).min(1).max(8),
  seoTitle: z.string().trim().min(3).max(120),
  seoDescription: z.string().trim().min(10).max(320),
  searchKeywords: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
  mediaDescriptions: z
    .array(
      z.object({
        mediaId: z.string(),
        caption: z.string().max(260),
        altText: z.string().max(260),
      }),
    )
    .optional()
    .default([]),
});

function defaultServiceCategories(repair: RepairForGeneration): string[] {
  const deviceLabel = DEVICE_CATEGORY_LABEL[repair.deviceCategory];
  const text = `${repair.reportedFault} ${repair.diagnosisAndRepair}`.toLowerCase();
  const cats = new Set<string>([`${deviceLabel} Repair`]);
  if (/screen|display|lcd|oled|glass/.test(text)) cats.add("Screen Replacement");
  if (/battery|charge|charging|port|usb-c|lightning/.test(text)) cats.add("Battery & Charging");
  if (/water|liquid|corrosion|spill/.test(text)) cats.add("Liquid Damage");
  if (/board|motherboard|logic board|solder|short|ic\b/.test(text)) cats.add("Board-Level Repair");
  if (/hdmi|gpu|thermal|paste|fan|overheat/.test(text)) cats.add("Thermal & Port Repair");
  if (/keyboard|trackpad|hinge/.test(text)) cats.add("Hardware Replacement");
  if (/data|recovery|ssd|hdd|drive/.test(text)) cats.add("Data & Storage");
  if (/bios|firmware|os|boot|software/.test(text)) cats.add("Diagnostics & Software");
  return [...cats].slice(0, 6);
}

function buildFallbackDraft(
  repair: RepairForGeneration,
  clean: Record<
    "manufacturer" | "model" | "reportedFault" | "diagnosisAndRepair" | "technicianNotes",
    string
  >,
  flags: PrivacyFlag[],
): GeneratedDraftContent {
  const deviceName = `${clean.manufacturer} ${clean.model}`.trim();
  const outcomeLabel = REPAIR_OUTCOME_LABEL[repair.repairOutcome];
  const shortFault =
    clean.reportedFault.split(/[.!?\n]/)[0]?.trim().slice(0, 72) || "fault diagnosis";
  const title = `${deviceName} — ${shortFault}`.slice(0, 140);
  const serviceCategories = defaultServiceCategories(repair);

  const faultDescription = clean.reportedFault.endsWith(".")
    ? `This ${deviceName} came in with the following reported issue: ${clean.reportedFault}`
    : `This ${deviceName} came in with the following reported issue: ${clean.reportedFault}.`;

  const workSummary = clean.diagnosisAndRepair.endsWith(".")
    ? clean.diagnosisAndRepair
    : `${clean.diagnosisAndRepair}.`;

  const outcomeSummary =
    repair.repairOutcome === "repaired"
      ? `Repair outcome: ${outcomeLabel}. The reported fault was addressed based on the technician's completed work record.`
      : `Repair outcome: ${outcomeLabel}. Status reflects the technician's recorded bench result.`;

  const seoTitle = `${deviceName} Repair: ${shortFault}`.slice(0, 70);
  const seoDescription = `${deviceName} came in with ${shortFault.toLowerCase()}. ${workSummary}`
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  const searchKeywords = [
    `${clean.manufacturer} repair`,
    `${deviceName} repair`,
    ...serviceCategories.map((c) => c.toLowerCase()),
  ]
    .filter((v, i, a) => v && a.indexOf(v) === i)
    .slice(0, 10);

  const selectedMedia: SelectedMedia[] = repair.media.map((m, i) => {
    const roleLabel =
      m.role === "before" ? "Before repair" : m.role === "after" ? "After repair" : "Repair detail";
    return {
      mediaId: m.id,
      role: m.role,
      caption: `${roleLabel} — ${deviceName}`,
      altText: `${roleLabel} photo of ${deviceName} (${shortFault})`,
      sortOrder: i,
    };
  });

  const slug = slugify(`${deviceName}-${shortFault}`).slice(0, 100) || `repair-${repair.id.slice(0, 8)}`;

  return {
    slug,
    title,
    faultDescription,
    workSummary,
    outcomeSummary,
    deviceCategory: repair.deviceCategory,
    serviceCategories,
    seoTitle,
    seoDescription,
    searchKeywords,
    selectedMedia,
    privacyFlags: flags,
    generatedByModel: "tavelle-structured-fallback",
  };
}

function buildPrompt(
  repair: RepairForGeneration,
  clean: Record<
    "manufacturer" | "model" | "reportedFault" | "diagnosisAndRepair" | "technicianNotes",
    string
  >,
): string {
  const mediaList =
    repair.media.length > 0
      ? repair.media
          .map((m) => `- mediaId="${m.id}" role="${m.role}" fileName="${m.fileName}"`)
          .join("\n")
      : "(no photographs attached)";

  return [
    "You turn real bench repair records into factual, naturally written website case studies.",
    "STRICT RULES:",
    "- Use ONLY facts present in the record below. NEVER invent parts, measurements, turnaround times, warranties, prices, or outcomes.",
    "- Do NOT guarantee results or make marketing claims.",
    "- Do NOT stuff keywords; write clearly for someone experiencing a similar issue.",
    "- Exclude ALL customer-identifying details, names, emails, phone numbers, addresses, serial numbers, IMEIs, and passcodes.",
    "- Do NOT include technician notes if they appear internal or sensitive.",
    "- Return STRICT JSON matching the requested schema with no markdown fences.",
    "",
    "REPAIR RECORD:",
    `Device category: ${DEVICE_CATEGORY_LABEL[repair.deviceCategory]}`,
    `Manufacturer: ${clean.manufacturer}`,
    `Model: ${clean.model}`,
    `Reported fault: ${clean.reportedFault}`,
    `Diagnosis & repair performed: ${clean.diagnosisAndRepair}`,
    `Recorded outcome: ${REPAIR_OUTCOME_LABEL[repair.repairOutcome]}`,
    clean.technicianNotes ? `Additional factual context: ${clean.technicianNotes}` : "",
    "",
    "ATTACHED MEDIA:",
    mediaList,
    "",
    "Return JSON object with keys:",
    "title, faultDescription, workSummary, outcomeSummary, serviceCategories (string[]), seoTitle, seoDescription, searchKeywords (string[]), mediaDescriptions ([{ mediaId, caption, altText }]).",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(trimmed);
  const raw = fenced ? fenced[1]!.trim() : trimmed;
  return JSON.parse(raw);
}

/**
 * Transform a repair record into a factual website content draft using Tavelle
 * Intelligence's Gemini configuration, with deterministic fallback when
 * GEMINI_API_KEY is not configured or all models fail.
 */
export async function generateRepairContentDraft(
  env: Env,
  repair: RepairForGeneration,
): Promise<GeneratedDraftContent> {
  // First pass: detect and redact sensitive info from operational text.
  const firstScan = scanAndRedactSensitiveInfo({
    manufacturer: repair.manufacturer,
    model: repair.model,
    reportedFault: repair.reportedFault,
    diagnosisAndRepair: repair.diagnosisAndRepair,
    technicianNotes: repair.technicianNotes,
  });

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return buildFallbackDraft(repair, firstScan.sanitized, firstScan.flags);
  }

  const prompt = buildPrompt(repair, firstScan.sanitized);
  const models = resolveCandidateModels(env);
  const timeoutMs = resolveTimeoutMs(env);

  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim();
      if (!text) continue;
      const parsed = GeminiDraftSchema.safeParse(extractJsonObject(text));
      if (!parsed.success) continue;

      const out = parsed.data;
      // Second pass: ensure the generated draft contains no leaked sensitive data.
      const secondScan = scanAndRedactSensitiveInfo(
        {
          title: out.title,
          faultDescription: out.faultDescription,
          workSummary: out.workSummary,
          outcomeSummary: out.outcomeSummary,
          seoTitle: out.seoTitle,
          seoDescription: out.seoDescription,
        },
        firstScan.flags,
      );

      const mediaMap = new Map(out.mediaDescriptions.map((m) => [m.mediaId, m]));
      const selectedMedia: SelectedMedia[] = repair.media.map((m, i) => {
        const desc = mediaMap.get(m.id);
        const roleLabel =
          m.role === "before" ? "Before repair" : m.role === "after" ? "After repair" : "Repair detail";
        const captionRaw = desc?.caption || `${roleLabel} — ${firstScan.sanitized.manufacturer} ${firstScan.sanitized.model}`;
        const altRaw = desc?.altText || `${roleLabel} photo of ${firstScan.sanitized.manufacturer} ${firstScan.sanitized.model}`;
        const mScan = scanAndRedactSensitiveInfo({ captionRaw, altRaw });
        return {
          mediaId: m.id,
          role: m.role,
          caption: mScan.sanitized.captionRaw,
          altText: mScan.sanitized.altRaw,
          sortOrder: i,
        };
      });

      const slug =
        slugify(secondScan.sanitized.title).slice(0, 100) ||
        `repair-${repair.id.slice(0, 8)}`;

      return {
        slug,
        title: secondScan.sanitized.title,
        faultDescription: secondScan.sanitized.faultDescription,
        workSummary: secondScan.sanitized.workSummary,
        outcomeSummary: secondScan.sanitized.outcomeSummary,
        deviceCategory: repair.deviceCategory,
        serviceCategories: out.serviceCategories,
        seoTitle: secondScan.sanitized.seoTitle,
        seoDescription: secondScan.sanitized.seoDescription,
        searchKeywords: out.searchKeywords,
        selectedMedia,
        privacyFlags: secondScan.flags,
        generatedByModel: model,
      };
    } catch {
      // Try next fallback model.
    } finally {
      clearTimeout(timer);
    }
  }

  return buildFallbackDraft(repair, firstScan.sanitized, firstScan.flags);
}
