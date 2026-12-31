import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { StaffNotification, StaffNotificationPrefs } from "@tavelle/contracts";
import {
  checkStaffNotificationsNow,
  getStaffNotificationPrefs,
  getStaffPushKey,
  listStaffNotifications,
  markAllStaffNotificationsRead,
  markStaffNotificationRead,
  sendTestStaffNotification,
  subscribeStaffPush,
  updateStaffNotificationPrefs,
} from "../lib/api";
import { Icon, formatDate } from "./ui";

const KIND_LABEL: Record<StaffNotification["kind"], string> = {
  new_lead: "New lead",
  reminder: "Reminder",
  enquiry_unanswered: "Enquiry",
  content_review: "Content",
  followup_overdue: "Follow-up",
  task_overdue: "Task",
  invoice_overdue: "Invoice",
  proactive_nudge: "Alert",
};

function relativeAge(iso: string): string {
  const diffMs = Math.max(0, Date.now() - Date.parse(iso));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return formatDate(iso);
}

function keyBytes(base64Url: string) {
  const cleaned = base64Url.trim();
  const padded = cleaned
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(cleaned.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function canUsePush(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

function isAppleTouchDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function NotificationsMenu({
  open,
  onToggle,
  onClose,
  onAskAgent,
  businessId,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onAskAgent: (prompt: string) => void;
  businessId: string;
}) {
  const navigate = useNavigate();
  const [items, setItems] = useState<StaffNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [prefs, setPrefs] = useState<StaffNotificationPrefs | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [testing, setTesting] = useState(false);

  const refresh = useCallback(async () => {
    const [listRes, prefsRes] = await Promise.all([
      listStaffNotifications(),
      getStaffNotificationPrefs(),
    ]);
    if (listRes.ok) {
      setItems(listRes.data.notifications);
      setUnreadCount(listRes.data.unreadCount);
    }
    if (prefsRes.ok) {
      setPrefs(prefsRes.data.prefs);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void listStaffNotifications().then((res) => {
        if (res.ok) {
          setItems(res.data.notifications);
          setUnreadCount(res.data.unreadCount);
        }
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [businessId, refresh]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    if (!canUsePush() || Notification.permission !== "granted") return;
    // Keep this device's push endpoint registered silently when permission is already granted.
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const json = existing?.toJSON();
        if (!json?.endpoint) return;
        await subscribeStaffPush({
          endpoint: json.endpoint,
          keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
        });
      } catch {
        // Silent background sync only; explicit button surfaces any error.
      }
    })();
  }, [open, refresh]);

  async function onCheckNow() {
    setChecking(true);
    const res = await checkStaffNotificationsNow();
    setChecking(false);
    if (res.ok) {
      setItems(res.data.notifications);
      setUnreadCount(res.data.unreadCount);
    }
  }

  async function onMarkAllRead() {
    const res = await markAllStaffNotificationsRead();
    if (res.ok) {
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso })));
      setUnreadCount(0);
    }
  }

  async function onOpenItem(item: StaffNotification) {
    if (!item.readAt) {
      void markStaffNotificationRead(item.id);
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    onClose();
    navigate(item.href || "/app");
  }

  async function onAskFromItem(item: StaffNotification) {
    if (!item.readAt) {
      void markStaffNotificationRead(item.id);
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    onClose();
    onAskAgent(item.agentPrompt || `Help me handle: ${item.title}`);
  }

  async function onToggleProactive() {
    if (!prefs) return;
    const next = !prefs.proactiveEnabled;
    const res = await updateStaffNotificationPrefs({ proactiveEnabled: next });
    if (res.ok) setPrefs(res.data.prefs);
  }

  async function onEnablePush() {
    setPushStatus(null);
    if (!canUsePush()) {
      setPushStatus(
        isAppleTouchDevice()
          ? "Open Tavelle in Safari, tap Share → Add to Home Screen, open from the Home Screen icon, then tap Push alerts."
          : "Push alerts aren’t supported in this browser.",
      );
      return;
    }
    const keyRes = await getStaffPushKey();
    if (!keyRes.ok || !keyRes.data.publicKey) {
      setPushStatus("Push keys aren’t configured on this server yet.");
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushStatus("Browser notifications were blocked.");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(keyRes.data.publicKey),
        }));
      const json = sub.toJSON();
      if (!json.endpoint) {
        setPushStatus("Could not register device endpoint.");
        return;
      }
      const saveRes = await subscribeStaffPush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
      });
      if (saveRes.ok) {
        await updateStaffNotificationPrefs({ pushEnabled: true });
        setPushStatus("Push alerts enabled on this device.");
      } else {
        setPushStatus("Could not save push subscription.");
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : "unknown error";
      setPushStatus(`Could not enable push alerts: ${detail}`);
    }
  }

  async function onSendTestAlert() {
    setTesting(true);
    setPushStatus(null);
    const res = await sendTestStaffNotification({ includeEmail: true });
    setTesting(false);
    if (!res.ok) {
      setPushStatus("Could not send test alert.");
      return;
    }
    void refresh();
    const { pushed, emailed, subscriptions, vapidConfigured } = res.data;
    if (pushed > 0 && emailed) {
      setPushStatus(`Test sent: ${pushed} device${pushed === 1 ? "" : "s"} pushed, email sent.`);
    } else if (pushed > 0) {
      setPushStatus(`Test sent: ${pushed} device${pushed === 1 ? "" : "s"} pushed.`);
    } else if (emailed && subscriptions === 0) {
      setPushStatus("Test email sent. Tap Push alerts on your Home Screen app to register this device.");
    } else if (emailed) {
      setPushStatus("Test email sent, but push delivery failed.");
    } else if (!vapidConfigured) {
      setPushStatus("Push keys aren’t configured on this server yet.");
    } else {
      setPushStatus("In-app test alert created. Tap Push alerts on your Home Screen app to register this device.");
    }
  }

  return (
    <div className="barmenu notif-wrap" data-menu>
      <button
        type="button"
        className="icon-btn appbar__bell"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={unreadCount > 0 ? `Alerts (${unreadCount} unread)` : "Alerts"}
        onClick={onToggle}
      >
        <Icon name="bell" />
        {unreadCount > 0 && (
          <span className="appbar__bell-dot" aria-hidden="true">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="switcher__menu barmenu__menu notif-menu" role="menu" aria-label="Alerts">
          <div className="sheet-handle" aria-hidden="true" />
          <div className="notif-menu__head">
            <div className="notif-menu__title-wrap">
              <p className="notif-menu__title">Alerts</p>
              {unreadCount > 0 && (
                <span className="notif-menu__count" aria-label={`${unreadCount} unread`}>
                  {unreadCount}
                </span>
              )}
            </div>
            <div className="notif-menu__head-actions">
              <button
                type="button"
                className="notif-link-btn"
                disabled={checking}
                onClick={() => void onCheckNow()}
              >
                {checking ? "Checking…" : "Refresh"}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="notif-link-btn"
                  onClick={() => void onMarkAllRead()}
                >
                  Mark read
                </button>
              )}
            </div>
          </div>

          <div className="notif-menu__list">
            {items.length === 0 ? (
              <p className="notif-menu__empty">You’re all caught up. Nothing needs attention.</p>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className={item.readAt ? "notif-item" : "notif-item notif-item--unread"}
                >
                  <button
                    type="button"
                    className="notif-item__main"
                    onClick={() => void onOpenItem(item)}
                  >
                    <div className="notif-item__meta">
                      <span className="notif-item__kind-wrap">
                        {!item.readAt && <span className="notif-item__dot" aria-hidden="true" />}
                        <span className="notif-item__kind">{KIND_LABEL[item.kind]}</span>
                      </span>
                      <span className="notif-item__time">{relativeAge(item.createdAt)}</span>
                    </div>
                    <p className="notif-item__title">{item.title}</p>
                    {item.body && <p className="notif-item__body">{item.body}</p>}
                  </button>
                  {item.agentPrompt && (
                    <div className="notif-item__actions">
                      <button
                        type="button"
                        className="notif-item__ask"
                        onClick={() => void onAskFromItem(item)}
                      >
                        <Icon name="spark" />
                        <span>Ask Tavelle</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="notif-menu__foot">
            <button
              type="button"
              className="notif-pref-toggle"
              onClick={() => void onToggleProactive()}
            >
              <span>Auto-checks</span>
              <span className={prefs?.proactiveEnabled ? "tag tag--ok" : "tag"}>
                {prefs?.proactiveEnabled ? "On" : "Off"}
              </span>
            </button>
            <button
              type="button"
              className="notif-link-btn"
              disabled={testing}
              onClick={() => void onSendTestAlert()}
            >
              {testing ? "Sending…" : "Test alert"}
            </button>
            <button
              type="button"
              className="notif-link-btn"
              onClick={() => void onEnablePush()}
            >
              Push alerts
            </button>
          </div>
          {pushStatus && <p className="notif-menu__status">{pushStatus}</p>}
        </div>
      )}
    </div>
  );
}
