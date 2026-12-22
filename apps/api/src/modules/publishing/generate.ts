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
import { resolveCandidateModels, resolveTimeoutMs } from "../intelligence/gemini.js";
import { scanAndRedactSensitiveInfo } from "./privacy.js";

export type RepairForGeneration = {
  id: string;
  deviceCategory: DeviceCategory;
  manufacturer: string;
  model: string;
  reportedFault: string;
  initialCondition?: string;
  diagnosedFault?: string;
  diagnosisAndRepair: string;
  componentsInvolved?: string[];
  testingValidation?: string;
  repairOutcome: RepairOutcome;
  technicianNotes: string;
  businessContext?: { name: string };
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
  summary: string;
  faultDescription: string;
  diagnosisSummary: string;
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
  summary: z.string().trim().min(10).max(500).optional().default(""),
  faultDescription: z.string().trim().min(10).max(3000),
  diagnosisSummary: z.string().trim().min(5).max(3000).optional().default(""),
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

function ensureSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function truncateWords(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut)
    .replace(/[\s.,;:—–-]+$/, "")
    .trim();
}

function buildCleanSlug(raw: string, maxLen = 96): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return truncateSlug(normalized, maxLen);
}

function truncateSlug(slug: string, maxLen: number): string {
  if (slug.length <= maxLen) return slug;
  const cut = slug.slice(0, maxLen);
  const lastDash = cut.lastIndexOf("-");
  return (lastDash > Math.floor(maxLen * 0.5) ? cut.slice(0, lastDash) : cut).replace(/-+$/, "");
}

function stripRedactionPlaceholders(text: string): string {
  const token = String.raw`\[(?:email|phone|serial|IMEI|credential|address) removed\]`;
  const tokenGroup = new RegExp(
    String.raw`(?:\b(?:customer|contact|call|email|phone|reach(?:\s+out)?)\s*:?\s*)?${token}(?:\s*(?:or|and|,|\/|-)\s*${token})*`,
    "gi",
  );
  return text
    .replace(tokenGroup, "")
    .replace(new RegExp(String.raw`\s*${token}`, "gi"), "")
    .replace(/\b(?:or|and)\s*([.!?])/gi, "$1")
    .replace(/\s+([.!?])/g, "$1")
    .replace(/\.\s*\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function defaultServiceCategories(repair: RepairForGeneration): string[] {
  const deviceLabel = DEVICE_CATEGORY_LABEL[repair.deviceCategory];
  // Exclude initialCondition so phrases like "screen intact" don't misclassify the repair.
  const workText = [
    repair.manufacturer,
    repair.model,
    repair.reportedFault,
    repair.diagnosedFault ?? "",
    repair.diagnosisAndRepair,
    (repair.componentsInvolved ?? []).join(" "),
  ]
    .join(" ")
    .toLowerCase();

  const cats = new Set<string>([`${deviceLabel} Repair`]);
  if (/\bipods?\b/.test(workText)) cats.add("iPod Repair");
  if (/\b(?:flash|iflash|microsd|ssd|upgrade|upgraded)\b/.test(workText)) {
    cats.add("Storage & Upgrades");
  }
  if (/\b(?:screen|display|lcd|oled|digitiser|digitizer|glass)\b/.test(workText)) {
    cats.add("Screen Replacement");
  }
  if (/\b(?:battery|charge|charging|usb-c|lightning|30-pin|mag(?:safe)?)\b/.test(workText)) {
    cats.add("Battery & Charging");
  }
  if (/\b(?:water|liquid|corrosion|spill)\b/.test(workText)) cats.add("Liquid Damage");
  if (/\b(?:board|motherboard|logic board|solder|microsolder|short(?:ed)?|ic)\b/.test(workText)) {
    cats.add("Board-Level Repair");
  }
  if (/\b(?:hdmi|gpu|thermal|paste|fan|overheat|port)\b/.test(workText)) {
    cats.add("Thermal & Port Repair");
  }
  if (/\b(?:keyboard|trackpad|hinge)\b/.test(workText)) cats.add("Hardware Replacement");
  if (/\b(?:hdd|hard drive|drive|storage)\b/.test(workText)) {
    cats.add("Storage & Drive Replacement");
  }
  if (/\b(?:bios|firmware|os|boot|software|rockbox)\b/.test(workText)) {
    cats.add("Diagnostics & Software");
  }
  return [...cats].slice(0, 6);
}

type CleanFields = {
  manufacturer: string;
  model: string;
  reportedFault: string;
  initialCondition: string;
  diagnosedFault: string;
  diagnosisAndRepair: string;
  componentsText: string;
  testingValidation: string;
  technicianNotes: string;
};

export function buildFallbackDraft(
  repair: RepairForGeneration,
  clean: CleanFields,
  flags: PrivacyFlag[],
): GeneratedDraftContent {
  const deviceName = `${clean.manufacturer} ${clean.model}`.trim();
  const outcomeLabel = REPAIR_OUTCOME_LABEL[repair.repairOutcome];
  const shortFault =
    truncateWords(
      stripRedactionPlaceholders(clean.reportedFault).split(/[.!?\n]/)[0] ?? "",
      72,
    ) || "fault diagnosis";
  const title = truncateWords(`${deviceName} — ${shortFault}`, 140);
  const serviceCategories = defaultServiceCategories(repair);

  // 1. Before it arrived (customer-reported problem + bench arrival condition).
  const arrivalParts: string[] = [
    ensureSentence(stripRedactionPlaceholders(clean.reportedFault)),
  ];
  if (clean.initialCondition) {
    arrivalParts.push(
      ensureSentence(`On arrival: ${stripRedactionPlaceholders(clean.initialCondition)}`),
    );
  }
  const faultDescription = arrivalParts.join(" ");

  // 2. What was wrong (diagnosed cause/findings, distinct from reported symptoms).
  const diagnosisSummary = clean.diagnosedFault
    ? ensureSentence(stripRedactionPlaceholders(clean.diagnosedFault))
    : "Inspected on the bench to confirm the reported fault.";

  // 3. What was done (repair work + components involved).
  const workParts: string[] = [ensureSentence(stripRedactionPlaceholders(clean.diagnosisAndRepair))];
  if (clean.componentsText) {
    workParts.push(
      ensureSentence(`Parts: ${stripRedactionPlaceholders(clean.componentsText)}`),
    );
  }
  const workSummary = workParts.filter(Boolean).join(" ");

  // 4. Condition on completion (verified outcome + testing performed).
  const outcomeSummary = clean.testingValidation
    ? `${outcomeLabel}. ${ensureSentence(stripRedactionPlaceholders(clean.testingValidation))}`
    : `${outcomeLabel}.`;

  const summary = truncateWords(
    `${deviceName} (${shortFault.toLowerCase()}): ${clean.diagnosedFault ? ensureSentence(stripRedactionPlaceholders(clean.diagnosedFault)) : ensureSentence(stripRedactionPlaceholders(clean.diagnosisAndRepair))} Outcome: ${outcomeLabel}.`,
    260,
  );

  const seoTitle = truncateWords(`${deviceName} Repair: ${shortFault}`, 65);
  const seoDescription = truncateWords(
    `${deviceName} — ${shortFault.toLowerCase()}. ${stripRedactionPlaceholders(clean.diagnosedFault || clean.diagnosisAndRepair)}`,
    160,
  );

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

  const slug =
    buildCleanSlug(`${deviceName}-${shortFault}`, 96) || `repair-${repair.id.slice(0, 8)}`;

  return {
    slug,
    title,
    summary,
    faultDescription,
    diagnosisSummary,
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

function buildPrompt(repair: RepairForGeneration, clean: CleanFields): string {
  const mediaList =
    repair.media.length > 0
      ? repair.media
          .map((m) => `- mediaId="${m.id}" role="${m.role}" fileName="${m.fileName}"`)
          .join("\n")
      : "(no photographs attached)";

  const businessLine = repair.businessContext?.name
    ? `Business: ${repair.businessContext.name}`
    : "";

  return [
    "You turn real bench repair records into concise, factual, searchable website repair gallery case studies.",
    businessLine,
    "Every repair case MUST answer four fundamental questions clearly and concisely (do NOT pad into a long blog post):",
    "1. faultDescription — What happened to the device before it arrived? Keep customer-reported symptoms distinct from technician arrival observations.",
    "2. diagnosisSummary — What was wrong with it? State only confirmed findings or diagnosed cause from the record. If root cause wasn't confirmed, say so plainly.",
    "3. workSummary — What did the technician do to resolve the problem? Include actual components replaced or repaired if recorded.",
    "4. outcomeSummary — What condition was the device in when completed? Include the recorded outcome and testing performed.",
    "",
    "STRICT RULES:",
    "- Use ONLY facts present in the record below. NEVER invent parts, measurements, test steps, turnaround times, warranties, prices, or outcomes.",
    "- Keep Australian English spelling (e.g. colour, anodised, centre, recognised).",
    "- Do NOT guarantee results, use marketing filler, or stuff keywords.",
    "- Do NOT claim or imply data retrieval/recovery services.",
    "- Exclude ALL customer-identifying details, names, emails, phone numbers, addresses, serial numbers, IMEIs, and passcodes.",
    "- Exclude internal technician notes if they appear internal or sensitive.",
    "- Target seoTitle <= 65 characters and seoDescription <= 160 characters.",
    "- Return STRICT JSON matching the requested schema with no markdown fences.",
    "",
    "REPAIR RECORD:",
    `Device category: ${DEVICE_CATEGORY_LABEL[repair.deviceCategory]}`,
    `Manufacturer: ${clean.manufacturer}`,
    `Model: ${clean.model}`,
    `Customer-reported fault: ${clean.reportedFault}`,
    clean.initialCondition ? `Initial arrival condition: ${clean.initialCondition}` : "",
    clean.diagnosedFault ? `Diagnosed fault / findings: ${clean.diagnosedFault}` : "",
    `Work performed: ${clean.diagnosisAndRepair}`,
    clean.componentsText ? `Components involved: ${clean.componentsText}` : "",
    `Recorded outcome: ${REPAIR_OUTCOME_LABEL[repair.repairOutcome]}`,
    clean.testingValidation ? `Testing & validation performed: ${clean.testingValidation}` : "",
    clean.technicianNotes ? `Additional factual context: ${clean.technicianNotes}` : "",
    "",
    "ATTACHED MEDIA:",
    mediaList,
    "",
    "Return JSON object with keys:",
    "title, summary (1-2 factual sentences), faultDescription, diagnosisSummary, workSummary, outcomeSummary, serviceCategories (string[]), seoTitle, seoDescription, searchKeywords (string[]), mediaDescriptions ([{ mediaId, caption, altText }]).",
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
 * Transform a repair record into a factual 4-question website case study draft
 * using Tavelle Intelligence's Gemini configuration, with deterministic fallback
 * when GEMINI_API_KEY is not configured or all models fail.
 */
export async function generateRepairContentDraft(
  env: Env,
  repair: RepairForGeneration,
): Promise<GeneratedDraftContent> {
  const componentsRaw = (repair.componentsInvolved ?? []).filter(Boolean).join(", ");
  // First pass: detect and redact sensitive info from operational text.
  const firstScan = scanAndRedactSensitiveInfo({
    manufacturer: repair.manufacturer,
    model: repair.model,
    reportedFault: repair.reportedFault,
    initialCondition: repair.initialCondition ?? "",
    diagnosedFault: repair.diagnosedFault ?? "",
    diagnosisAndRepair: repair.diagnosisAndRepair,
    componentsText: componentsRaw,
    testingValidation: repair.testingValidation ?? "",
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
      const fallback = buildFallbackDraft(repair, firstScan.sanitized, firstScan.flags);
      // Second pass: ensure the generated draft contains no leaked sensitive data.
      const secondScan = scanAndRedactSensitiveInfo(
        {
          title: out.title,
          summary: out.summary || fallback.summary,
          faultDescription: out.faultDescription,
          diagnosisSummary: out.diagnosisSummary || fallback.diagnosisSummary,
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
        const captionRaw =
          desc?.caption ||
          `${roleLabel} — ${firstScan.sanitized.manufacturer} ${firstScan.sanitized.model}`;
        const altRaw =
          desc?.altText ||
          `${roleLabel} photo of ${firstScan.sanitized.manufacturer} ${firstScan.sanitized.model}`;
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
        buildCleanSlug(stripRedactionPlaceholders(secondScan.sanitized.title), 96) ||
        `repair-${repair.id.slice(0, 8)}`;

      return {
        slug,
        title: stripRedactionPlaceholders(secondScan.sanitized.title),
        summary: stripRedactionPlaceholders(secondScan.sanitized.summary),
        faultDescription: stripRedactionPlaceholders(secondScan.sanitized.faultDescription),
        diagnosisSummary: stripRedactionPlaceholders(secondScan.sanitized.diagnosisSummary),
        workSummary: stripRedactionPlaceholders(secondScan.sanitized.workSummary),
        outcomeSummary: stripRedactionPlaceholders(secondScan.sanitized.outcomeSummary),
        deviceCategory: repair.deviceCategory,
        serviceCategories: out.serviceCategories,
        seoTitle: truncateWords(stripRedactionPlaceholders(secondScan.sanitized.seoTitle), 65),
        seoDescription: truncateWords(stripRedactionPlaceholders(secondScan.sanitized.seoDescription), 160),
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
