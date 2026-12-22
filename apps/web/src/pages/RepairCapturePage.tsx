import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  DEVICE_CATEGORY_LABEL,
  type DeviceCategory,
  type MeResponse,
  type RepairMediaRole,
  type RepairOutcome,
} from "@tavelle/contracts";
import { createRepair, fetchMe, switchBusiness, uploadRepairMedia } from "../lib/api";
import { compressRepairImage } from "../lib/image-resize";
import { authClient } from "../lib/auth-client";
import { Icon } from "../app/ui";
import { Splash } from "../shell/Splash";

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

/**
 * Dedicated mobile-first repair capture screen (/capture).
 * Designed to take < 60 seconds at the bench, with large touch targets,
 * native camera capture, and keyboard voice dictation support.
 */
export function RepairCapturePage() {
  const { data: session, isPending } = authClient.useSession();
  const navigate = useNavigate();

  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [deviceCategory, setDeviceCategory] = useState<DeviceCategory>("phone");
  const [manufacturer, setManufacturer] = useState("");
  const [model, setModel] = useState("");
  const [reportedFault, setReportedFault] = useState("");
  const [diagnosisAndRepair, setDiagnosisAndRepair] = useState("");
  const [repairOutcome, setRepairOutcome] = useState<RepairOutcome>("repaired");
  const [technicianNotes, setTechnicianNotes] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    id: string;
    label: string;
    photoCount: number;
    uploadWarnings: string[];
  } | null>(null);

  const beforeCamRef = useRef<HTMLInputElement>(null);
  const afterCamRef = useRef<HTMLInputElement>(null);
  const beforePickRef = useRef<HTMLInputElement>(null);
  const afterPickRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isPending && !session) {
      navigate(`/sign-in?next=${encodeURIComponent("/capture")}`, { replace: true });
    }
  }, [isPending, session, navigate]);

  async function loadMe() {
    setLoadError(null);
    const res = await fetchMe();
    if (!res.ok) {
      setLoadError(res.error);
      return;
    }
    setMe(res.data);
  }

  useEffect(() => {
    if (session) void loadMe();
  }, [session]);

  useEffect(() => {
    return () => {
      for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    };
  }, [photos]);

  const publishingBusinesses = useMemo(
    () => (me?.businesses ?? []).filter((b) => b.modules.includes("publishing")),
    [me],
  );

  const activeBusiness: MeResponse["businesses"][number] | null = useMemo(() => {
    if (!me) return null;
    return me.businesses.find((b) => b.id === me.activeBusinessId) ?? null;
  }, [me]);

  const activeHasPublishing = Boolean(activeBusiness?.modules.includes("publishing"));

  async function onSwitchBusiness(businessId: string) {
    const res = await switchBusiness(businessId);
    if (res.ok) {
      await loadMe();
      setError(null);
    } else {
      setError(`Could not switch business: ${res.error}`);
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
    setPhotos((prev) => [...prev, ...next].slice(0, 12));
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  function resetForm() {
    for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    setPhotos([]);
    setManufacturer("");
    setModel("");
    setReportedFault("");
    setDiagnosisAndRepair("");
    setRepairOutcome("repaired");
    setTechnicianNotes("");
    setError(null);
    setSubmitted(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!manufacturer.trim() || !model.trim() || !reportedFault.trim() || !diagnosisAndRepair.trim()) {
      setError("Fill in manufacturer, model, reported fault, and repair performed.");
      return;
    }

    setSubmitting(true);
    const isMobile = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
    const res = await createRepair({
      deviceCategory,
      manufacturer: manufacturer.trim(),
      model: model.trim(),
      reportedFault: reportedFault.trim(),
      diagnosisAndRepair: diagnosisAndRepair.trim(),
      repairOutcome,
      technicianNotes: technicianNotes.trim(),
      captureSource: isMobile ? "web_mobile" : "web_desktop",
    });

    if (!res.ok) {
      setSubmitting(false);
      setError(res.error);
      return;
    }

    const uploadWarnings: string[] = [];
    let uploaded = 0;
    for (const photo of photos) {
      const compressed = await compressRepairImage(photo.file);
      const up = await uploadRepairMedia(res.data.repair.id, compressed, photo.role);
      if (up.ok) {
        uploaded++;
      } else {
        uploadWarnings.push(`${photo.file.name}: ${up.error}`);
      }
    }

    setSubmitting(false);
    setSubmitted({
      id: res.data.repair.id,
      label: `${res.data.repair.manufacturer} ${res.data.repair.model}`,
      photoCount: uploaded,
      uploadWarnings,
    });
  }

  if (isPending || !session) return <Splash>Checking session…</Splash>;
  if (loadError) {
    return (
      <Splash>
        <p>{loadError}</p>
        <button type="button" className="btn btn--primary" onClick={() => void loadMe()}>
          Try again
        </button>
      </Splash>
    );
  }
  if (!me) return <Splash>Loading capture…</Splash>;

  const beforePhotos = photos.filter((p) => p.role === "before");
  const afterPhotos = photos.filter((p) => p.role === "after");

  return (
    <div className="capture-shell">
      <header className="capture-bar">
        <div className="capture-bar__brand">
          <span className="tavelle-mark" aria-hidden="true" />
          <div>
            <span className="capture-bar__title">Repair Capture</span>
            <span className="capture-bar__sub">
              {activeBusiness?.name ?? "No business"} · {me.user.name}
            </span>
          </div>
        </div>
        <Link className="btn btn--ghost capture-bar__link" to="/app/publishing">
          Review
        </Link>
      </header>

      <main className="capture-main">
        {publishingBusinesses.length > 1 && (
          <div className="capture-card">
            <label className="field">
              <span>Business</span>
              <select
                value={activeBusiness?.id ?? ""}
                onChange={(e) => void onSwitchBusiness(e.target.value)}
              >
                {publishingBusinesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {!activeHasPublishing ? (
          <div className="capture-card capture-empty">
            <p className="frame__state-title">Repairs &amp; publishing is off</p>
            {publishingBusinesses.length > 0 ? (
              <div className="capture-chip-grid">
                {publishingBusinesses.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="capture-chip"
                    onClick={() => void onSwitchBusiness(b.id)}
                  >
                    Switch to {b.name}
                  </button>
                ))}
              </div>
            ) : (
              <Link className="btn btn--primary" to="/app/settings#features">
                Open business settings
              </Link>
            )}
          </div>
        ) : submitted ? (
          <div className="capture-card capture-done">
            <div className="capture-done__icon" aria-hidden="true">
              <Icon name="check" />
            </div>
            <h1>Saved</h1>
            <p>
              <strong>{submitted.label}</strong>
              {submitted.photoCount > 0
                ? ` with ${submitted.photoCount} photo${submitted.photoCount === 1 ? "" : "s"}.`
                : "."}
            </p>
            {submitted.uploadWarnings.length > 0 && (
              <div className="callout callout--warn" role="alert">
                {submitted.uploadWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}
            <div className="capture-done__actions">
              <button
                type="button"
                className="btn btn--primary capture-submit"
                onClick={resetForm}
              >
                Capture another
              </button>
              <Link className="btn btn--ghost capture-submit" to="/app/publishing">
                Open in Tavelle
              </Link>
            </div>
          </div>
        ) : (
          <form className="capture-form" onSubmit={(e) => void onSubmit(e)} noValidate>
            {error && (
              <div className="callout callout--error" role="alert">
                {error}
              </div>
            )}

            <section className="capture-card">
              <div className="capture-label">Device category</div>
              <div className="capture-chip-grid" role="group" aria-label="Device category">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`capture-chip${deviceCategory === cat ? " capture-chip--active" : ""}`}
                    aria-pressed={deviceCategory === cat}
                    onClick={() => setDeviceCategory(cat)}
                  >
                    {DEVICE_CATEGORY_LABEL[cat]}
                  </button>
                ))}
              </div>

              <div className="capture-row">
                <label className="field">
                  <span>Manufacturer</span>
                  <input
                    list="capture-manufacturers"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="Apple, Samsung…"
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
                  <span>Model</span>
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="iPhone 14 Pro, PS5…"
                    autoComplete="off"
                    required
                  />
                </label>
              </div>
            </section>

            <section className="capture-card">
              <label className="field">
                <span>Reported fault</span>
                <textarea
                  rows={3}
                  value={reportedFault}
                  onChange={(e) => setReportedFault(e.target.value)}
                  placeholder="Type or dictate with keyboard mic…"
                  required
                />
              </label>

              <label className="field">
                <span>Diagnosis &amp; repair performed</span>
                <textarea
                  rows={4}
                  value={diagnosisAndRepair}
                  onChange={(e) => setDiagnosisAndRepair(e.target.value)}
                  placeholder="What was tested, replaced, or repaired…"
                  required
                />
              </label>

              <div className="capture-label">Outcome</div>
              <div className="capture-chip-grid" role="group" aria-label="Repair outcome">
                {OUTCOMES.map((out) => (
                  <button
                    key={out.value}
                    type="button"
                    className={`capture-chip${repairOutcome === out.value ? " capture-chip--active" : ""}`}
                    aria-pressed={repairOutcome === out.value}
                    onClick={() => setRepairOutcome(out.value)}
                  >
                    {out.label}
                  </button>
                ))}
              </div>

              <label className="field">
                <span>Technician notes (optional, private)</span>
                <textarea
                  rows={2}
                  value={technicianNotes}
                  onChange={(e) => setTechnicianNotes(e.target.value)}
                  placeholder="Internal notes — never published."
                />
              </label>
            </section>

            <section className="capture-card">
              <div className="capture-media-block">
                <div className="capture-media-head">
                  <span>Before photos</span>
                  <span className="capture-count">{beforePhotos.length}</span>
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
                {beforePhotos.length > 0 && (
                  <div className="capture-thumbs">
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

              <div className="capture-media-block">
                <div className="capture-media-head">
                  <span>After photos</span>
                  <span className="capture-count">{afterPhotos.length}</span>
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
                {afterPhotos.length > 0 && (
                  <div className="capture-thumbs">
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

            <div className="capture-submit-wrap">
              <div className="capture-submit-inner">
                <button
                  type="submit"
                  className="btn btn--primary capture-submit"
                  disabled={submitting}
                >
                  {submitting ? "Saving repair…" : "Submit repair"}
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
