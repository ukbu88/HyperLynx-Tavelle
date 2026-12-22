import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useOutletContext, Link, useSearchParams } from "react-router-dom";
import type { MeResponse } from "@tavelle/contracts";
import {
  DEVICE_CATEGORY_LABEL,
  REPAIR_OUTCOME_LABEL,
  type Customer,
  type DeviceCategory,
  type RepairMedia,
  type RepairMediaRole,
  type RepairOutcome,
  type RepairRecord,
} from "@tavelle/contracts";
import {
  createClientNote,
  createRepair,
  deleteRepairMedia,
  getRepair,
  listCustomers,
  listRepairs,
  updateRepair,
  uploadRepairMedia,
} from "../lib/api";
import { compressRepairImage } from "../lib/image-resize";
import type { OrgWorkspace } from "./AppLayout";
import { Icon, PageHeader, SegmentedControl } from "./ui";

const CATEGORIES: DeviceCategory[] = ["phone", "laptop", "tablet", "desktop", "console", "other"];
const OUTCOMES: Array<{ value: RepairOutcome; label: string }> = [
  { value: "repaired", label: "Repaired" },
  { value: "partially_repaired", label: "Partial" },
  { value: "diagnostic_only", label: "Diagnostic" },
  { value: "awaiting_parts", label: "Awaiting parts" },
  { value: "unrepairable", label: "Unrepairable" },
];

const MANUFACTURERS = [
  "Apple",
  "Samsung",
  "Google",
  "Sony",
  "Microsoft",
  "Nintendo",
  "Dell",
  "HP",
  "Lenovo",
  "Asus",
  "Acer",
];

type PendingPhoto = {
  id: string;
  file: File;
  role: RepairMediaRole;
  previewUrl: string;
};

type CaptureStep = "before" | "after";

function inferDeviceCategory(brand: string, model: string): DeviceCategory | null {
  const text = `${brand} ${model}`.toLowerCase();
  if (!text.trim()) return null;
  if (
    /\b(?:ipod|airpods?|apple watch|watch|beats|headphone|earbud|speaker|camera|drone|gopro|router|nas|dac|amp)\b/.test(
      text,
    )
  ) {
    return "other";
  }
  if (/\b(?:ipad|galaxy tab|surface pro|surface go|fire hd|tablet)\b/.test(text)) return "tablet";
  if (
    /\b(?:ps5|ps4|ps3|playstation|xbox|nintendo|switch|steam deck|rog ally|legion go|game\s?boy|3ds|wii|psp|vita|dualsense|joy-con|controller|console)\b/.test(
      text,
    )
  ) {
    return "console";
  }
  if (
    /\b(?:macbook|thinkpad|xps|latitude|inspiron|elitebook|probook|pavilion|envy|spectre|zenbook|vivobook|zephyrus|ideapad|legion|yoga|surface laptop|chromebook|razer blade|swift|aspire|nitro|laptop|notebook|ultrabook)\b/.test(
      text,
    )
  ) {
    return "laptop";
  }
  if (
    /\b(?:imac|mac mini|mac studio|mac pro|optiplex|precision|desktop|tower|custom pc|gaming pc|workstation|all-in-one)\b/.test(
      text,
    )
  ) {
    return "desktop";
  }
  if (
    /\b(?:iphone|galaxy\s?[saz]|galaxy note|pixel|oneplus|oppo|xiaomi|redmi|motorola|moto\s|nothing phone|xperia|nokia|huawei|phone)\b/.test(
      text,
    )
  ) {
    return "phone";
  }
  return null;
}

export type RepairCaptureFormProps = {
  repairId?: string;
  customerId?: string;
  customerName?: string;
  embedded?: boolean;
  business?: MeResponse["businesses"][number];
  notify?: (message: string, tone?: "ok" | "error") => void;
  onSaved?: (info: {
    id: string;
    label: string;
    status: "in_progress" | "completed";
  }) => void;
  onCancel?: () => void;
  onSwitchToRepair?: (repairId: string) => void;
};

/**
 * Shared two-step repair capture form used both inside Tavelle's pull-up
 * <SlideOver> sheet (from + New, Content, and Customer Detail) and on the
 * full-page /capture route inside <AppLayout>.
 */
export function RepairCaptureForm({
  repairId: initialRepairId,
  customerId: initialCustomerId = "",
  customerName: preselectedCustomerName = "",
  embedded = false,
  business: businessProp,
  notify: notifyProp,
  onSaved,
  onCancel,
  onSwitchToRepair,
}: RepairCaptureFormProps) {
  const outletCtx = useOutletContext<OrgWorkspace | null>();
  const activeBusiness = businessProp ?? outletCtx?.activeBusiness ?? null;
  const notify = notifyProp ?? outletCtx?.notify ?? (() => {});
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeRepairId, setActiveRepairId] = useState<string | null>(initialRepairId || null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [inProgressRepairs, setInProgressRepairs] = useState<RepairRecord[]>([]);
  const [loadingRecord, setLoadingRecord] = useState(Boolean(initialRepairId));

  const [step, setStep] = useState<CaptureStep>("before");
  const [existingMedia, setExistingMedia] = useState<RepairMedia[]>([]);

  const [customerId, setCustomerId] = useState(initialCustomerId);
  const [sourceReference, setSourceReference] = useState("");
  const [deviceCategory, setDeviceCategory] = useState<DeviceCategory>("phone");
  const [categoryTouched, setCategoryTouched] = useState(Boolean(initialRepairId));
  const [manufacturer, setManufacturer] = useState("");
  const [model, setModel] = useState("");
  const [reportedFault, setReportedFault] = useState("");
  const [initialCondition, setInitialCondition] = useState("");
  const [diagnosedFault, setDiagnosedFault] = useState("");
  const [diagnosisAndRepair, setDiagnosisAndRepair] = useState("");
  const [componentsText, setComponentsText] = useState("");
  const [testingValidation, setTestingValidation] = useState("");
  const [repairOutcome, setRepairOutcome] = useState<RepairOutcome>("repaired");
  const [technicianNotes, setTechnicianNotes] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);

  const [submitting, setSubmitting] = useState<"progress" | "complete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    id: string;
    label: string;
    status: "in_progress" | "completed";
    photoCount: number;
    uploadWarnings: string[];
  } | null>(null);

  const beforeCamRef = useRef<HTMLInputElement>(null);
  const afterCamRef = useRef<HTMLInputElement>(null);
  const beforePickRef = useRef<HTMLInputElement>(null);
  const afterPickRef = useRef<HTMLInputElement>(null);

  const activeHasCrm = Boolean(activeBusiness?.modules.includes("crm"));
  const activeHasPublishing = Boolean(activeBusiness?.modules.includes("publishing"));
  const activeBusinessId = activeBusiness?.id ?? "";

  useEffect(() => {
    setActiveRepairId(initialRepairId || null);
  }, [initialRepairId]);

  useEffect(() => {
    if (initialCustomerId) setCustomerId(initialCustomerId);
  }, [initialCustomerId]);

  useEffect(() => {
    return () => {
      for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    };
  }, [photos]);

  useEffect(() => {
    if (!activeHasCrm) return;
    let cancelled = false;
    void listCustomers().then((res) => {
      if (!cancelled && res.ok) {
        setCustomers(
          res.data.customers
            .filter((c) => c.status !== "archived")
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeHasCrm, activeBusinessId]);

  // Load resumable in-progress bench repairs for quick 1-tap switching.
  useEffect(() => {
    if (!activeHasPublishing || activeRepairId) return;
    let cancelled = false;
    void listRepairs().then((res) => {
      if (!cancelled && res.ok) {
        setInProgressRepairs(
          res.data.repairs.filter((r) => (r.captureStatus ?? "completed") === "in_progress"),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeHasPublishing, activeBusinessId, activeRepairId, submitted]);

  // Hydrate an existing capture when resuming an in-progress or saved repair.
  useEffect(() => {
    if (!activeRepairId || !activeHasPublishing) {
      setLoadingRecord(false);
      return;
    }
    let cancelled = false;
    setLoadingRecord(true);
    setError(null);
    void getRepair(activeRepairId).then((res) => {
      if (cancelled) return;
      setLoadingRecord(false);
      if (!res.ok) {
        setError(`Could not load repair: ${res.error}`);
        return;
      }
      const r = res.data.repair;
      setCustomerId(r.clientId ?? "");
      setSourceReference(r.sourceReference ?? "");
      setDeviceCategory(r.deviceCategory);
      setCategoryTouched(true);
      setManufacturer(r.manufacturer);
      setModel(r.model);
      setReportedFault(r.reportedFault);
      setInitialCondition(r.initialCondition ?? "");
      setDiagnosedFault(r.diagnosedFault ?? "");
      setDiagnosisAndRepair(r.diagnosisAndRepair ?? "");
      setComponentsText((r.componentsInvolved ?? []).join(", "));
      setTestingValidation(r.testingValidation ?? "");
      setRepairOutcome(r.repairOutcome);
      setTechnicianNotes(r.technicianNotes ?? "");
      setExistingMedia(r.media ?? []);
      setStep((r.captureStatus ?? "completed") === "in_progress" ? "after" : "before");
    });
    return () => {
      cancelled = true;
    };
  }, [activeRepairId, activeHasPublishing, activeBusinessId]);

  function openInPlaceRepair(id: string) {
    if (onSwitchToRepair) {
      onSwitchToRepair(id);
      return;
    }
    setActiveRepairId(id);
    if (!embedded) {
      const next = new URLSearchParams(searchParams);
      next.set("id", id);
      setSearchParams(next, { replace: true });
    }
  }

  function addFiles(role: RepairMediaRole, e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setError(null);
    const next: PendingPhoto[] = [];
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp", "image/jpg"].includes(file.type.toLowerCase())) {
        const ext = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
        if (!["jpg", "jpeg", "png", "webp"].includes(ext)) {
          setError(`Unsupported image format (${file.name}). Use JPEG, PNG or WebP.`);
          continue;
        }
      }
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        role,
        previewUrl: URL.createObjectURL(file),
      });
    }
    const maxPending = Math.max(0, 12 - existingMedia.length);
    setPhotos((prev) => [...prev, ...next].slice(0, maxPending));
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  async function removeExistingPhoto(mediaId: string) {
    if (!activeRepairId) return;
    const res = await deleteRepairMedia(activeRepairId, mediaId);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setExistingMedia((prev) => prev.filter((m) => m.id !== mediaId));
  }

  function resetForm() {
    for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    setPhotos([]);
    setExistingMedia([]);
    setActiveRepairId(null);
    setSourceReference("");
    setDeviceCategory("phone");
    setCategoryTouched(false);
    setManufacturer("");
    setModel("");
    setReportedFault("");
    setInitialCondition("");
    setDiagnosedFault("");
    setDiagnosisAndRepair("");
    setComponentsText("");
    setTestingValidation("");
    setRepairOutcome("repaired");
    setTechnicianNotes("");
    setStep("before");
    setError(null);
    setNotice(null);
    setSubmitted(null);
    if (!embedded && searchParams.has("id")) {
      const next = new URLSearchParams(searchParams);
      next.delete("id");
      setSearchParams(next, { replace: true });
    }
  }

  async function uploadPendingPhotos(id: string) {
    const uploadWarnings: string[] = [];
    let uploaded = 0;
    const remaining: PendingPhoto[] = [];
    for (const photo of photos) {
      const compressed = await compressRepairImage(photo.file);
      const up = await uploadRepairMedia(id, compressed, photo.role);
      if (up.ok) {
        uploaded++;
        URL.revokeObjectURL(photo.previewUrl);
        setExistingMedia((prev) => [...prev, up.data.media]);
      } else {
        uploadWarnings.push(`${photo.file.name}: ${up.error}`);
        remaining.push(photo);
      }
    }
    setPhotos(remaining);
    return { uploaded, uploadWarnings };
  }

  function parseComponents(): string[] {
    return componentsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }

  async function saveCapture(targetStatus: "in_progress" | "completed") {
    setError(null);
    setNotice(null);

    if (!manufacturer.trim() || !model.trim() || !reportedFault.trim()) {
      setStep("before");
      setError("Fill in brand, model, and problem first.");
      return;
    }
    if (targetStatus === "completed" && !diagnosisAndRepair.trim()) {
      setStep("after");
      setError("Describe the fix before finishing the repair.");
      return;
    }

    setSubmitting(targetStatus === "completed" ? "complete" : "progress");
    const isMobile = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
    const componentsInvolved = parseComponents();

    const payload = {
      captureStatus: targetStatus,
      sourceReference: sourceReference.trim() || null,
      clientId: customerId || null,
      deviceCategory,
      manufacturer: manufacturer.trim(),
      model: model.trim(),
      reportedFault: reportedFault.trim(),
      initialCondition: initialCondition.trim(),
      diagnosedFault: diagnosedFault.trim(),
      diagnosisAndRepair: diagnosisAndRepair.trim(),
      componentsInvolved,
      testingValidation: testingValidation.trim(),
      repairOutcome,
      technicianNotes: technicianNotes.trim(),
    };

    const res = activeRepairId
      ? await updateRepair(activeRepairId, payload)
      : await createRepair({
          ...payload,
          captureSource: isMobile ? "web_mobile" : "web_desktop",
          sourceSystem: "tavelle",
        });

    if (!res.ok) {
      setSubmitting(null);
      setError(res.error);
      return;
    }

    const saved = res.data.repair;
    const label = `${saved.manufacturer} ${saved.model}`;
    setActiveRepairId(saved.id);
    const { uploaded, uploadWarnings } = await uploadPendingPhotos(saved.id);

    if (targetStatus === "in_progress") {
      setSubmitting(null);
      if (!embedded && !searchParams.has("id")) {
        const next = new URLSearchParams(searchParams);
        next.set("id", saved.id);
        setSearchParams(next, { replace: true });
      }
      const msg =
        uploadWarnings.length > 0
          ? `Progress saved with warnings: ${uploadWarnings.join("; ")}`
          : "Progress saved on bench.";
      setNotice(msg);
      notify(msg, uploadWarnings.length > 0 ? "error" : "ok");
      onSaved?.({ id: saved.id, label, status: "in_progress" });
      return;
    }

    if (customerId) {
      const noteLines = [
        `Type: repair logged`,
        `Device: ${manufacturer.trim()} ${model.trim()}`,
        `Outcome: ${REPAIR_OUTCOME_LABEL[repairOutcome]}`,
        `Repair ID: ${saved.id}`,
        ...(diagnosedFault.trim() ? [`Found: ${diagnosedFault.trim()}`] : []),
        ``,
        diagnosisAndRepair.trim(),
      ].join("\n");
      void createClientNote({
        clientId: customerId,
        body: noteLines.slice(0, 4000),
        visibility: "internal",
      });
    }

    setSubmitting(null);
    setSubmitted({
      id: saved.id,
      label,
      status: "completed",
      photoCount: existingMedia.length + uploaded,
      uploadWarnings,
    });
    notify(`${label} saved — draft ready to review.`);
    onSaved?.({ id: saved.id, label, status: "completed" });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (step === "before") {
      setStep("after");
      return;
    }
    void saveCapture("completed");
  }

  function onBrandChange(nextBrand: string) {
    setManufacturer(nextBrand);
    if (!categoryTouched) {
      const inferred = inferDeviceCategory(nextBrand, model);
      if (inferred) setDeviceCategory(inferred);
    }
  }

  function onModelChange(nextModel: string) {
    setModel(nextModel);
    if (!categoryTouched) {
      const inferred = inferDeviceCategory(manufacturer, nextModel);
      if (inferred) setDeviceCategory(inferred);
    }
  }

  const beforeExisting = existingMedia.filter((m) => m.role === "before");
  const afterExisting = existingMedia.filter((m) => m.role !== "before");
  const beforePhotos = photos.filter((p) => p.role === "before");
  const afterPhotos = photos.filter((p) => p.role === "after");
  const autoDetectedCategory =
    !categoryTouched && inferDeviceCategory(manufacturer, model) !== null;

  const doneBody = submitted && (
    <div className={embedded ? "capture-done" : "frame capture-done"}>
      <div className="capture-done__icon" aria-hidden="true">
        <Icon name="check" />
      </div>
      <h2 className="capture-done__title">Saved</h2>
      <p>
        <strong>{submitted.label}</strong> — draft ready to review.
      </p>
      {submitted.uploadWarnings.length > 0 && (
        <div className="callout callout--warn" role="alert">
          {submitted.uploadWarnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
      <div className="capture-done__actions">
        <Link
          className="btn btn--primary"
          to={`/app/publishing?open=${encodeURIComponent(submitted.id)}`}
          onClick={() => onCancel?.()}
        >
          Review draft
        </Link>
        <button type="button" className="btn btn--ghost" onClick={resetForm}>
          New capture
        </button>
        {embedded && onCancel && (
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Done
          </button>
        )}
        {!embedded && customerId && (
          <Link className="btn btn--ghost" to={`/app/customers/${customerId}`}>
            Back to{" "}
            {customers.find((c) => c.id === customerId)?.name ||
              preselectedCustomerName ||
              "customer"}
          </Link>
        )}
      </div>
    </div>
  );

  const formContent = loadingRecord ? (
    <div className={embedded ? "frame__state" : "frame frame__state"}>
      <span className="skeleton" style={{ width: "52%" }} />
    </div>
  ) : submitted ? (
    doneBody
  ) : (
    <form
      className={embedded ? "form capture-form capture-form--embedded" : "form capture-form"}
      onSubmit={onSubmit}
      noValidate
    >
      {!activeRepairId && inProgressRepairs.length > 0 && (
        <section
          className={embedded ? "capture-resume" : "frame capture-section capture-resume"}
          aria-label="In progress on bench"
        >
          <span className="field__label">In progress on bench</span>
          <div className="capture-resume__list">
            {inProgressRepairs.slice(0, 4).map((r) => (
              <button
                key={r.id}
                type="button"
                className="capture-resume__item"
                onClick={() => openInPlaceRepair(r.id)}
              >
                <strong>
                  {r.manufacturer} {r.model}
                </strong>
                <span>{r.reportedFault}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="capture-step-bar">
        <SegmentedControl<CaptureStep>
          label="Capture step"
          value={step}
          onChange={setStep}
          options={[
            { value: "before", label: "Before" },
            { value: "after", label: "After" },
          ]}
        />
      </div>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <div className="callout callout--ok" role="status">
          {notice}
        </div>
      )}

      {step === "before" ? (
        <>
          <section className={embedded ? "capture-group" : "frame capture-section"}>
            <div className="form__pair">
              <label className="field">
                <span className="field__label">Brand</span>
                <input
                  list="capture-manufacturers"
                  value={manufacturer}
                  onChange={(e) => onBrandChange(e.target.value)}
                  placeholder="Apple, Sony…"
                  autoComplete="off"
                  required
                />
                <datalist id="capture-manufacturers">
                  {MANUFACTURERS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span className="field__label">Model</span>
                <input
                  value={model}
                  onChange={(e) => onModelChange(e.target.value)}
                  placeholder="iPod Classic, PS5…"
                  autoComplete="off"
                  required
                />
              </label>
            </div>

            <label className="field">
              <span className="field__label">
                Device
                {autoDetectedCategory && <span className="capture-auto-tag">Auto</span>}
              </span>
              <select
                value={deviceCategory}
                onChange={(e) => {
                  setDeviceCategory(e.target.value as DeviceCategory);
                  setCategoryTouched(true);
                }}
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {DEVICE_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field__label">Problem</span>
              <textarea
                rows={3}
                value={reportedFault}
                onChange={(e) => setReportedFault(e.target.value)}
                placeholder="What’s wrong with it?"
                required
              />
            </label>
          </section>

          <section className={embedded ? "capture-group" : "frame capture-section"}>
            <div className="capture-media-block">
              <div className="capture-media-head">
                <span className="field__label">Before photos</span>
                <span className="capture-count">
                  {beforeExisting.length + beforePhotos.length}
                </span>
              </div>
              <div className="capture-media-actions">
                <button
                  type="button"
                  className="btn btn--ghost capture-cam-btn"
                  onClick={() => beforeCamRef.current?.click()}
                >
                  <Icon name="camera" /> Take photo
                </button>
                <button
                  type="button"
                  className="btn btn--ghost capture-cam-btn"
                  onClick={() => beforePickRef.current?.click()}
                >
                  <Icon name="upload" /> Choose
                </button>
              </div>
              <input
                ref={beforeCamRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                multiple
                hidden
                onChange={(e) => addFiles("before", e)}
              />
              <input
                ref={beforePickRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                hidden
                onChange={(e) => addFiles("before", e)}
              />
              {(beforeExisting.length > 0 || beforePhotos.length > 0) && (
                <div className="capture-thumbs">
                  {beforeExisting.map((m) => (
                    <div key={m.id} className="capture-thumb">
                      <img src={m.viewUrl} alt="Saved before repair photo" />
                      <button
                        type="button"
                        aria-label="Remove saved photo"
                        onClick={() => void removeExistingPhoto(m.id)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))}
                  {beforePhotos.map((p) => (
                    <div key={p.id} className="capture-thumb">
                      <img src={p.previewUrl} alt="Before repair preview" />
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={() => removePhoto(p.id)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <details
            className="form-accordion"
            open={Boolean(customerId || sourceReference || initialCondition)}
          >
            <summary className="form-accordion__summary">More details</summary>
            <div className="form-accordion__body">
              <label className="field">
                <span className="field__label">Condition on arrival</span>
                <textarea
                  rows={2}
                  value={initialCondition}
                  onChange={(e) => setInitialCondition(e.target.value)}
                  placeholder="Scuffs, prior work, no power…"
                />
              </label>
              <div className="form__pair">
                {activeHasCrm && (
                  <label className="field">
                    <span className="field__label">Customer</span>
                    <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                      <option value="">None</option>
                      {preselectedCustomerIdFallback(customerId, customers, preselectedCustomerName)}
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="field">
                  <span className="field__label">Job ref</span>
                  <input
                    value={sourceReference}
                    onChange={(e) => setSourceReference(e.target.value)}
                    placeholder="HUS-001042"
                    autoComplete="off"
                  />
                </label>
              </div>
            </div>
          </details>
        </>
      ) : (
        <>
          <section className={embedded ? "capture-group" : "frame capture-section"}>
            <label className="field">
              <span className="field__label">Cause found</span>
              <textarea
                rows={2}
                value={diagnosedFault}
                onChange={(e) => setDiagnosedFault(e.target.value)}
                placeholder="What actually failed?"
              />
            </label>

            <label className="field">
              <span className="field__label">Fix</span>
              <textarea
                rows={3}
                value={diagnosisAndRepair}
                onChange={(e) => setDiagnosisAndRepair(e.target.value)}
                placeholder="What you replaced or repaired…"
                required
              />
            </label>

            <label className="field">
              <span className="field__label">Result</span>
              <select
                value={repairOutcome}
                onChange={(e) => setRepairOutcome(e.target.value as RepairOutcome)}
              >
                {OUTCOMES.map((out) => (
                  <option key={out.value} value={out.value}>
                    {out.label}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className={embedded ? "capture-group" : "frame capture-section"}>
            <div className="capture-media-block">
              <div className="capture-media-head">
                <span className="field__label">After photos</span>
                <span className="capture-count">
                  {afterExisting.length + afterPhotos.length}
                </span>
              </div>
              <div className="capture-media-actions">
                <button
                  type="button"
                  className="btn btn--ghost capture-cam-btn"
                  onClick={() => afterCamRef.current?.click()}
                >
                  <Icon name="camera" /> Take photo
                </button>
                <button
                  type="button"
                  className="btn btn--ghost capture-cam-btn"
                  onClick={() => afterPickRef.current?.click()}
                >
                  <Icon name="upload" /> Choose
                </button>
              </div>
              <input
                ref={afterCamRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                multiple
                hidden
                onChange={(e) => addFiles("after", e)}
              />
              <input
                ref={afterPickRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                hidden
                onChange={(e) => addFiles("after", e)}
              />
              {(afterExisting.length > 0 || afterPhotos.length > 0) && (
                <div className="capture-thumbs">
                  {afterExisting.map((m) => (
                    <div key={m.id} className="capture-thumb">
                      <img src={m.viewUrl} alt="Saved after repair photo" />
                      <button
                        type="button"
                        aria-label="Remove saved photo"
                        onClick={() => void removeExistingPhoto(m.id)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))}
                  {afterPhotos.map((p) => (
                    <div key={p.id} className="capture-thumb">
                      <img src={p.previewUrl} alt="After repair preview" />
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={() => removePhoto(p.id)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <details
            className="form-accordion"
            open={Boolean(componentsText || testingValidation || technicianNotes)}
          >
            <summary className="form-accordion__summary">Parts, checks &amp; private note</summary>
            <div className="form-accordion__body">
              <label className="field">
                <span className="field__label">Parts used</span>
                <input
                  value={componentsText}
                  onChange={(e) => setComponentsText(e.target.value)}
                  placeholder="iFlash Quad, 256GB microSD…"
                  autoComplete="off"
                />
              </label>

              <label className="field">
                <span className="field__label">Checks done</span>
                <textarea
                  rows={2}
                  value={testingValidation}
                  onChange={(e) => setTestingValidation(e.target.value)}
                  placeholder="Booted, synced, charging verified…"
                />
              </label>

              <label className="field">
                <span className="field__label">Private note</span>
                <textarea
                  rows={2}
                  value={technicianNotes}
                  onChange={(e) => setTechnicianNotes(e.target.value)}
                  placeholder="Bench only — never published"
                />
              </label>
            </div>
          </details>
        </>
      )}

      <div className={embedded ? "form__actions capture-actions" : "frame capture-actions-bar"}>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={submitting !== null}
          onClick={() => void saveCapture("in_progress")}
        >
          {submitting === "progress" ? "Saving…" : "Save"}
        </button>
        {step === "before" ? (
          <button type="submit" className="btn btn--primary">
            Next
          </button>
        ) : (
          <button type="submit" className="btn btn--primary" disabled={submitting !== null}>
            {submitting === "complete" ? "Saving…" : "Finish"}
          </button>
        )}
      </div>
    </form>
  );

  if (embedded) return formContent;

  return (
    <>
      <PageHeader
        title={activeRepairId ? "Resume capture" : "Capture repair"}
        actions={
          <Link className="btn btn--ghost" to="/app/publishing">
            Content
          </Link>
        }
      />
      <div className="capture-page-wrap">{formContent}</div>
    </>
  );
}

function preselectedCustomerIdFallback(
  customerId: string,
  customers: Customer[],
  preselectedCustomerName: string,
) {
  if (!customerId || customers.some((c) => c.id === customerId)) return null;
  return <option value={customerId}>{preselectedCustomerName || "Selected customer"}</option>;
}
