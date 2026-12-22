import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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
import { getViewCache, setViewCache } from "../lib/view-cache";
import { Field, SegmentedControl, SlideOver, formatDateTime } from "./ui";

export function CustomerOutreachTab({
  customerId,
  customerName,
  businessName,
  contacts,
  onCount,
  autoFocusBody,
}: {
  customerId: string;
  customerName: string;
  businessName: string;
  contacts: Contact[];
  onCount?: (n: number) => void;
  autoFocusBody?: boolean;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const cachedMessages = getViewCache<OutreachMessage[]>(
    activeBusiness.id,
    `customer:${customerId}:outreach`,
  );
  const cachedTemplates = getViewCache<OutreachTemplate[]>(
    activeBusiness.id,
    "outreach:templates",
  );
  const [messages, setMessages] = useState<OutreachMessage[]>(cachedMessages ?? []);
  const [templates, setTemplates] = useState<OutreachTemplate[]>(cachedTemplates ?? []);
  const [loading, setLoading] = useState<boolean>(cachedMessages === undefined);

  const [channel, setChannel] = useState<OutreachChannel>("sms");
  const [recipient, setRecipient] = useState("");
  const [contactId, setContactId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  // Template manager SlideOver state
  const [editingTemplates, setEditingTemplates] = useState(false);
  const [tplEditId, setTplEditId] = useState<string | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplChannel, setTplChannel] = useState<OutreachChannel>("sms");
  const [tplSubject, setTplSubject] = useState("");
  const [tplBody, setTplBody] = useState("");
  const [savingTpl, setSavingTpl] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const primaryContact = useMemo(
    () => contacts.find((c) => c.isPrimary) ?? contacts[0] ?? null,
    [contacts],
  );

  const loadAll = useCallback(async () => {
    const hasCached =
      getViewCache<OutreachMessage[]>(activeBusiness.id, `customer:${customerId}:outreach`) !==
      undefined;
    if (!hasCached) setLoading(true);
    const [mRes, tRes] = await Promise.all([
      listCustomerOutreach(customerId),
      listOutreachTemplates(),
    ]);
    setLoading(false);
    if (mRes.ok) {
      setMessages(mRes.data.messages);
      setViewCache(activeBusiness.id, `customer:${customerId}:outreach`, mRes.data.messages);
      onCount?.(mRes.data.messages.length);
    }
    if (tRes.ok) {
      setTemplates(tRes.data.templates);
      setViewCache(activeBusiness.id, "outreach:templates", tRes.data.templates);
    }
  }, [activeBusiness.id, customerId, onCount]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (autoFocusBody) {
      window.setTimeout(() => bodyRef.current?.focus(), 60);
    }
  }, [autoFocusBody]);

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

  function applyTemplate(tpl: OutreachTemplate) {
    setTemplateId(tpl.id);
    const vars = {
      customerName: primaryContact?.name || customerName,
      businessName,
    };
    if (tpl.channel === "email") setSubject(renderOutreachTemplate(tpl.subject ?? "", vars));
    setBody(renderOutreachTemplate(tpl.body, vars));
    bodyRef.current?.focus();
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
        <div className="frame__head outreach-head">
          <h2 id="outreach-compose-heading" className="frame__title">
            Send message
          </h2>
          <SegmentedControl
            label="Channel"
            value={channel}
            options={[
              { value: "sms", label: "SMS" },
              { value: "email", label: "Email" },
            ]}
            onChange={(ch) => {
              setChannel(ch);
              setTemplateId("");
            }}
          />
        </div>

        <form className="outreach-form" onSubmit={(e) => void onSend(e)}>
          <Field label={channel === "sms" ? "To mobile" : "To email"}>
            <input
              type={channel === "sms" ? "tel" : "email"}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={channel === "sms" ? "0412 345 678" : "customer@example.com"}
              required
            />
          </Field>

          {contacts.length > 1 && (
            <div className="quick-chips">
              {contacts.map((c) => {
                const target = channel === "sms" ? c.phone : c.email;
                if (!target) return null;
                const active = recipient === target;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={active ? "quick-chip quick-chip--active" : "quick-chip"}
                    onClick={() => {
                      setRecipient(target);
                      setContactId(c.id);
                    }}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          )}

          {channelTemplates.length > 0 && (
            <div className="outreach-templates">
              <div className="outreach-templates__head">
                <span className="outreach-templates__label">Quick replies</span>
                <button
                  type="button"
                  className="link-btn link-btn--sm"
                  onClick={() => {
                    startNewTemplate();
                    setEditingTemplates(true);
                  }}
                >
                  Edit
                </button>
              </div>
              <div className="quick-chips">
                {channelTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={templateId === tpl.id ? "quick-chip quick-chip--active" : "quick-chip"}
                    onClick={() => applyTemplate(tpl)}
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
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
              ref={bodyRef}
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                channel === "sms"
                  ? "Write a short SMS update…"
                  : "Write your email message…"
              }
              required
            />
          </Field>

          <div className="outreach-actions">
            <button type="submit" className="btn btn--primary" disabled={sending}>
              {sending ? "Sending…" : channel === "sms" ? "Send SMS" : "Send email"}
            </button>
            {channelTemplates.length === 0 && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  startNewTemplate();
                  setEditingTemplates(true);
                }}
              >
                Manage templates
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="frame" aria-labelledby="outreach-history-heading">
        <div className="frame__head">
          <h3 id="outreach-history-heading" className="frame__title">
            History
          </h3>
        </div>
        {loading ? (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "40%" }} />
          </div>
        ) : messages.length === 0 ? (
          <p className="dash__none dash__none--pad">No messages sent yet.</p>
        ) : (
          <ul className="outreach-list">
            {messages.map((m) => (
              <li key={m.id} className="outreach-msg">
                <div className="outreach-msg__meta">
                  <span className="outreach-msg__who">
                    <span className="tag">{m.channel.toUpperCase()}</span>
                    <strong>{m.recipient}</strong>
                    <span className={m.status === "sent" ? "badge badge--active" : "tag pub-tag--danger"}>
                      {m.status}
                    </span>
                  </span>
                  <time className="rows__date num" dateTime={m.createdAt}>
                    {formatDateTime(m.createdAt)}
                  </time>
                </div>
                {m.subject && <div className="outreach-msg__subject">{m.subject}</div>}
                <p className="outreach-msg__body">{m.body}</p>
                {m.error && <div className="field__hint">{m.error}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SlideOver
        open={editingTemplates}
        title="Message templates"
        onClose={() => setEditingTemplates(false)}
      >
        <div className="stack">
          <ul className="outreach-tpl-list">
            {templates.map((t) => (
              <li key={t.id} className="outreach-tpl-row">
                <div className="rows__stack">
                  <span className="rows__name">
                    {t.name} <span className="tag">{t.channel.toUpperCase()}</span>
                  </span>
                  <span className="rows__sub">
                    {t.body.slice(0, 80)}
                    {t.body.length > 80 ? "…" : ""}
                  </span>
                </div>
                <div className="outreach-tpl-row__actions">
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
                </div>
              </li>
            ))}
          </ul>

          <form className="form" onSubmit={(e) => void onSaveTemplate(e)}>
            <div className="form__pair">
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
            <Field label="Body" hint="Supports {{customerName}} and {{businessName}}.">
              <textarea rows={4} value={tplBody} onChange={(e) => setTplBody(e.target.value)} required />
            </Field>
            <div className="form__actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={savingTpl}>
                {savingTpl ? "Saving…" : tplEditId ? "Save template" : "Create template"}
              </button>
              {tplEditId && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={startNewTemplate}>
                  New
                </button>
              )}
            </div>
          </form>
        </div>
      </SlideOver>
    </div>
  );
}
