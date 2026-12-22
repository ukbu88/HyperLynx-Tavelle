import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  renderOutreachTemplate,
  type Contact,
  type OutreachChannel,
  type OutreachMessage,
  type OutreachTemplate,
} from "@tavelle/contracts";
import {
  createOutreachTemplate,
  deleteOutreachTemplate,
  listCustomerOutreach,
  listOutreachTemplates,
  sendCustomerOutreach,
  updateOutreachTemplate,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field, formatDateTime } from "./ui";

export function CustomerOutreachTab({
  customerId,
  customerName,
  businessName,
  contacts,
  onCount,
}: {
  customerId: string;
  customerName: string;
  businessName: string;
  contacts: Contact[];
  onCount?: (n: number) => void;
}) {
  const { notify } = useWorkspace();
  const [messages, setMessages] = useState<OutreachMessage[]>([]);
  const [templates, setTemplates] = useState<OutreachTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  const [channel, setChannel] = useState<OutreachChannel>("sms");
  const [recipient, setRecipient] = useState("");
  const [contactId, setContactId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  // Template manager state
  const [editingTemplates, setEditingTemplates] = useState(false);
  const [tplEditId, setTplEditId] = useState<string | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplChannel, setTplChannel] = useState<OutreachChannel>("sms");
  const [tplSubject, setTplSubject] = useState("");
  const [tplBody, setTplBody] = useState("");
  const [savingTpl, setSavingTpl] = useState(false);

  const primaryContact = useMemo(
    () => contacts.find((c) => c.isPrimary) ?? contacts[0] ?? null,
    [contacts],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [mRes, tRes] = await Promise.all([
      listCustomerOutreach(customerId),
      listOutreachTemplates(),
    ]);
    setLoading(false);
    if (mRes.ok) {
      setMessages(mRes.data.messages);
      onCount?.(mRes.data.messages.length);
    }
    if (tRes.ok) setTemplates(tRes.data.templates);
  }, [customerId, onCount]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Pre-fill recipient from primary contact when switching channel.
  useEffect(() => {
    if (!primaryContact) return;
    if (channel === "sms" && primaryContact.phone) {
      setRecipient(primaryContact.phone);
      setContactId(primaryContact.id);
    } else if (channel === "email" && primaryContact.email) {
      setRecipient(primaryContact.email);
      setContactId(primaryContact.id);
    }
  }, [channel, primaryContact]);

  const channelTemplates = useMemo(
    () => templates.filter((t) => t.channel === channel),
    [templates, channel],
  );

  function applyTemplate(id: string) {
    setTemplateId(id);
    const tpl = templates.find((t) => t.id === id);
    if (!tpl) return;
    const vars = {
      customerName: primaryContact?.name || customerName,
      businessName,
    };
    if (tpl.channel === "email") setSubject(renderOutreachTemplate(tpl.subject ?? "", vars));
    setBody(renderOutreachTemplate(tpl.body, vars));
  }

  async function onSend(e: FormEvent) {
    e.preventDefault();
    if (!recipient.trim() || !body.trim()) {
      return notify("Enter a recipient and message.", "error");
    }
    setSending(true);
    const res = await sendCustomerOutreach(customerId, {
      channel,
      recipient: recipient.trim(),
      contactId,
      templateId: templateId || null,
      subject: channel === "email" ? subject.trim() || null : null,
      body: body.trim(),
    });
    setSending(false);
    if (!res.ok) return notify(res.error, "error");

    setMessages((prev) => [res.data.message, ...prev]);
    onCount?.(messages.length + 1);
    setBody("");
    setSubject("");
    setTemplateId("");

    if (res.data.deliveryStatus === "sent") {
      notify(channel === "sms" ? "SMS sent" : "Email sent");
    } else if (res.data.deliveryStatus === "unconfigured") {
      notify("Logged in history (provider not configured yet)", "error");
    } else {
      notify("Logged in history (delivery failed)", "error");
    }
  }

  function startNewTemplate() {
    setTplEditId(null);
    setTplName("");
    setTplChannel(channel);
    setTplSubject("");
    setTplBody("");
  }

  function startEditTemplate(t: OutreachTemplate) {
    setTplEditId(t.id);
    setTplName(t.name);
    setTplChannel(t.channel);
    setTplSubject(t.subject ?? "");
    setTplBody(t.body);
  }

  async function onSaveTemplate(e: FormEvent) {
    e.preventDefault();
    if (!tplName.trim() || !tplBody.trim()) return notify("Name and body are required.", "error");
    setSavingTpl(true);
    const res = tplEditId
      ? await updateOutreachTemplate(tplEditId, {
          name: tplName.trim(),
          channel: tplChannel,
          subject: tplChannel === "email" ? tplSubject.trim() || null : null,
          body: tplBody.trim(),
        })
      : await createOutreachTemplate({
          name: tplName.trim(),
          channel: tplChannel,
          subject: tplChannel === "email" ? tplSubject.trim() || null : null,
          body: tplBody.trim(),
        });
    setSavingTpl(false);
    if (!res.ok) return notify(res.error, "error");
    const listRes = await listOutreachTemplates();
    if (listRes.ok) setTemplates(listRes.data.templates);
    startNewTemplate();
    notify(tplEditId ? "Template updated" : "Template created");
  }

  async function onDeleteTemplate(id: string) {
    const res = await deleteOutreachTemplate(id);
    if (!res.ok) return notify(res.error, "error");
    setTemplates((prev) => prev.filter((t) => t.id !== id));
    if (templateId === id) setTemplateId("");
    notify("Template deleted");
  }

  return (
    <div className="stack">
      <section className="frame" aria-labelledby="outreach-compose-heading">
        <div className="frame__head">
          <h2 id="outreach-compose-heading" className="frame__title">
            Send follow-up
          </h2>
          <div className="views views--inline" role="group" aria-label="Channel">
            {(["sms", "email"] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                aria-pressed={channel === ch}
                className={channel === ch ? "view view--active" : "view"}
                onClick={() => {
                  setChannel(ch);
                  setTemplateId("");
                }}
              >
                {ch === "sms" ? "SMS" : "Email"}
              </button>
            ))}
          </div>
        </div>

        <form className="portal-home__block stack" onSubmit={(e) => void onSend(e)}>
          <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            <Field label={channel === "sms" ? "Mobile number" : "Email address"}>
              <input
                type={channel === "sms" ? "tel" : "email"}
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={channel === "sms" ? "0412 345 678" : "customer@example.com"}
                required
              />
            </Field>
            <Field label="Template (optional)">
              <select value={templateId} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Choose a template…</option>
                {channelTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {contacts.length > 1 && (
            <div className="form__actions">
              {contacts.map((c) => {
                const target = channel === "sms" ? c.phone : c.email;
                if (!target) return null;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setRecipient(target);
                      setContactId(c.id);
                    }}
                  >
                    {c.name} ({target})
                  </button>
                );
              })}
            </div>
          )}

          {channel === "email" && (
            <Field label="Subject">
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={`Update from ${businessName}`}
              />
            </Field>
          )}

          <Field label="Message">
            <textarea
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                channel === "sms"
                  ? "Write a short SMS follow-up…"
                  : "Write your email message…"
              }
              required
            />
          </Field>

          <div className="form__actions" style={{ justifyContent: "space-between" }}>
            <button type="submit" className="btn btn--primary btn--sm" disabled={sending}>
              {sending ? "Sending…" : channel === "sms" ? "Send SMS" : "Send email"}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setEditingTemplates((v) => !v)}
            >
              {editingTemplates ? "Hide templates" : "Edit templates"}
            </button>
          </div>
        </form>
      </section>

      {editingTemplates && (
        <section className="frame" aria-labelledby="outreach-templates-heading">
          <div className="frame__head">
            <h3 id="outreach-templates-heading" className="frame__title">
              Message templates
            </h3>
            <button type="button" className="btn btn--ghost btn--sm" onClick={startNewTemplate}>
              New template
            </button>
          </div>
          <div className="portal-home__block stack">
            <ul className="rows">
              {templates.map((t) => (
                <li key={t.id} className="rows__link" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                  <span className="rows__stack">
                    <span className="rows__name">
                      {t.name} <span className="tag">{t.channel.toUpperCase()}</span>
                    </span>
                    <span className="rows__sub">{t.body.slice(0, 90)}{t.body.length > 90 ? "…" : ""}</span>
                  </span>
                  <span className="form__actions">
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => startEditTemplate(t)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => void onDeleteTemplate(t.id)}
                    >
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>

            <form className="stack" onSubmit={(e) => void onSaveTemplate(e)}>
              <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "1fr auto" }}>
                <Field label="Template name">
                  <input value={tplName} onChange={(e) => setTplName(e.target.value)} required />
                </Field>
                <Field label="Channel">
                  <select value={tplChannel} onChange={(e) => setTplChannel(e.target.value as OutreachChannel)}>
                    <option value="sms">SMS</option>
                    <option value="email">Email</option>
                  </select>
                </Field>
              </div>
              {tplChannel === "email" && (
                <Field label="Subject">
                  <input value={tplSubject} onChange={(e) => setTplSubject(e.target.value)} />
                </Field>
              )}
              <Field label="Body (supports {{customerName}} and {{businessName}})">
                <textarea rows={3} value={tplBody} onChange={(e) => setTplBody(e.target.value)} required />
              </Field>
              <div className="form__actions">
                <button type="submit" className="btn btn--primary btn--sm" disabled={savingTpl}>
                  {savingTpl ? "Saving…" : tplEditId ? "Save template" : "Create template"}
                </button>
                {tplEditId && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={startNewTemplate}>
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>
        </section>
      )}

      <section className="frame" aria-labelledby="outreach-history-heading">
        <div className="frame__head">
          <h3 id="outreach-history-heading" className="frame__title">
            Communication history
          </h3>
        </div>
        {loading ? (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "40%" }} />
          </div>
        ) : messages.length === 0 ? (
          <p className="dash__none dash__none--pad">No SMS or email follow-ups logged yet.</p>
        ) : (
          <ul className="rows">
            {messages.map((m) => (
              <li key={m.id} className="portal-home__block stack" style={{ gap: "0.3rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                  <span>
                    <span className="tag">{m.channel.toUpperCase()}</span>{" "}
                    <strong>{m.recipient}</strong>{" "}
                    <span className={m.status === "sent" ? "badge badge--active" : "tag pub-tag--danger"}>
                      {m.status}
                    </span>
                  </span>
                  <span className="rows__date num">{formatDateTime(m.createdAt)}</span>
                </div>
                {m.subject && <div className="rows__sub" style={{ fontWeight: 600 }}>{m.subject}</div>}
                <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{m.body}</p>
                {m.error && <div className="field__hint">{m.error}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
