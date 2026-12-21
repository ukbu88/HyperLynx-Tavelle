import { useMemo, useState, type FormEvent } from "react";
import { importCustomers, type CustomerImportRowInput } from "../lib/api";
import { Field } from "./ui";

/** Parse a single RFC-4180 style CSV line (supports quoted commas & escaped quotes). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const HEADER_ALIASES: Record<string, keyof CustomerImportRowInput> = {
  name: "name",
  business: "name",
  company: "name",
  customer: "name",
  client: "name",
  contact: "contactName",
  contactname: "contactName",
  contact_name: "contactName",
  person: "contactName",
  email: "email",
  phone: "phone",
  mobile: "phone",
  status: "status",
  source: "source",
  note: "note",
  notes: "note",
};

function parseCsvText(raw: string): CustomerImportRowInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const first = parseCsvLine(lines[0] ?? "");
  const normalized = first.map((h) => h.toLowerCase().replace(/[^a-z_]/g, ""));
  const hasHeader = normalized.some((h) => h in HEADER_ALIASES);
  const cols: Array<keyof CustomerImportRowInput | null> = hasHeader
    ? normalized.map((h) => HEADER_ALIASES[h] ?? null)
    : ["name", "contactName", "email", "phone", "status", "source", "note"];

  const start = hasHeader ? 1 : 0;
  const rows: CustomerImportRowInput[] = [];
  for (let i = start; i < lines.length && rows.length < 200; i += 1) {
    const cells = parseCsvLine(lines[i] ?? "");
    const row: Partial<CustomerImportRowInput> = {};
    cols.forEach((key, idx) => {
      if (!key) return;
      const val = (cells[idx] ?? "").trim();
      if (!val) return;
      if (key === "status") {
        const lower = val.toLowerCase();
        if (lower === "prospect" || lower === "active" || lower === "archived") {
          row.status = lower;
        }
      } else {
        row[key] = val;
      }
    });
    if (row.name) rows.push(row as CustomerImportRowInput);
  }
  return rows;
}

export function CustomersImportForm({
  onCancel,
  onImported,
}: {
  onCancel: () => void;
  onImported: (count: number) => void | Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => parseCsvText(text), [text]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const content = await file.text();
    setText(content);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (parsed.length === 0) return setError("Add at least one row with a customer name.");
    setBusy(true);
    setError(null);
    const res = await importCustomers(parsed);
    setBusy(false);
    if (!res.ok) return setError(`Import failed. ${res.error}`);
    await onImported(res.data.imported);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Upload a CSV file" hint="Columns: name, contact, email, phone, status, source, note.">
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
      </Field>

      <Field
        label="Or paste CSV rows"
        hint="Up to 200 rows per import. Status defaults to active (or prospect / archived)."
      >
        <textarea
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"name,contact,email,phone,status,note\nBluegum Plumbing,Sam Jones,sam@bluegum.com.au,0412 345 678,active,Existing site client"}
        />
      </Field>

      {parsed.length > 0 && (
        <p className="field__hint">
          Ready to import <strong>{parsed.length}</strong>{" "}
          {parsed.length === 1 ? "customer" : "customers"}
          {parsed.slice(0, 3).length > 0
            ? ` (${parsed.slice(0, 3).map((r) => r.name).join(", ")}${parsed.length > 3 ? "…" : ""})`
            : ""}
          .
        </p>
      )}

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}

      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || parsed.length === 0}>
          {busy ? "Importing…" : `Import ${parsed.length || ""} ${parsed.length === 1 ? "customer" : "customers"}`}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
