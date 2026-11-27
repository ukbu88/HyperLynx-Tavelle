import { useEffect, useState } from "react";
import { getPushKey, savePushSubscription } from "../lib/api";

/**
 * Two quiet offers on the customer's Home, never both at once: keep Tavelle on
 * the home screen, and once it is there (or on a computer), turn on
 * notifications. Each can be waved away for good.
 */

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

// Android offers its own install sheet through this event. It fires once, early,
// so it is caught here rather than inside a component that may not be up yet.
let installEvent: InstallEvent | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallEvent;
  });
}

const DISMISSED = { install: "tavelle.nudge.install", notify: "tavelle.nudge.notify" } as const;

function dismissed(key: keyof typeof DISMISSED) {
  try {
    return localStorage.getItem(DISMISSED[key]) === "1";
  } catch {
    return false;
  }
}

function dismiss(key: keyof typeof DISMISSED) {
  try {
    localStorage.setItem(DISMISSED[key], "1");
  } catch {
    // Private browsing: it will be offered again next time, which is fine.
  }
}

/** Opened from the home screen, not in a browser tab. */
function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isApple() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // An iPad that says it is a Mac.
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function canNotify() {
  return "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
}

function keyBytes(base64Url: string) {
  const padded = base64Url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64Url.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Registers this phone or browser for notifications, and tells the server. */
async function subscribe(publicKey: string) {
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const json = subscription.toJSON();
  if (!json.endpoint) return false;
  const res = await savePushSubscription({
    endpoint: json.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
  });
  return res.ok;
}

type Nudge =
  | { kind: "install"; how: "apple" | "prompt" | "menu" }
  | { kind: "notify"; publicKey: string }
  | { kind: "notify-on" }
  | { kind: "notify-blocked" }
  | null;

export function AppNudges({ business }: { business: string }) {
  const [nudge, setNudge] = useState<Nudge>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const installed = isInstalled();
      const touch = window.matchMedia("(pointer: coarse)").matches;
      // Phones first: get it onto the home screen. On an iPhone that is also
      // what makes notifications possible at all.
      if (!installed && touch && !dismissed("install")) {
        return setNudge({ kind: "install", how: isApple() ? "apple" : installEvent ? "prompt" : "menu" });
      }
      if (!canNotify() || Notification.permission === "denied") return;
      const res = await getPushKey();
      const publicKey = res.ok ? res.data.publicKey : null;
      if (cancelled || !publicKey) return;
      if (Notification.permission === "granted") {
        // Already allowed: make sure this device is registered, without asking again.
        return void subscribe(publicKey).catch(() => undefined);
      }
      if (!dismissed("notify")) setNudge({ kind: "notify", publicKey });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!nudge) return null;

  async function install() {
    if (!installEvent) return;
    setBusy(true);
    await installEvent.prompt();
    const choice = await installEvent.userChoice.catch(() => ({ outcome: "dismissed" }));
    installEvent = null;
    setBusy(false);
    if (choice.outcome !== "accepted") dismiss("install");
    setNudge(null);
  }

  async function turnOn(publicKey: string) {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        dismiss("notify");
        return setNudge(permission === "denied" ? { kind: "notify-blocked" } : null);
      }
      setNudge((await subscribe(publicKey)) ? { kind: "notify-on" } : null);
    } catch {
      setNudge(null);
    } finally {
      setBusy(false);
    }
  }

  if (nudge.kind === "notify-on") {
    return (
      <aside className="nudge" role="status">
        <div className="nudge__text">
          <p className="nudge__title">Notifications are on</p>
          <p>We’ll let you know when {business} sends you something.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNudge(null)}>
          Done
        </button>
      </aside>
    );
  }

  if (nudge.kind === "notify-blocked") {
    return (
      <aside className="nudge" role="status">
        <div className="nudge__text">
          <p className="nudge__title">Notifications are off</p>
          <p>To turn them on later, allow notifications for Tavelle in your device’s settings.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNudge(null)}>
          Got it
        </button>
      </aside>
    );
  }

  if (nudge.kind === "notify") {
    return (
      <aside className="nudge" aria-label="Notifications">
        <div className="nudge__text">
          <p className="nudge__title">Get told when something needs you</p>
          <p>A notification when {business} sends an approval, a quote, an invoice or a message.</p>
        </div>
        <div className="nudge__actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={() => void turnOn(nudge.publicKey)}
          >
            Turn on notifications
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              dismiss("notify");
              setNudge(null);
            }}
          >
            Not now
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="nudge" aria-label="Add to your home screen">
      <div className="nudge__text">
        <p className="nudge__title">Keep Tavelle on your home screen</p>
        {nudge.how === "apple" && (
          <p>
            Tap the Share button in your browser, then <strong>Add to Home Screen</strong>. It opens
            like an app, and can notify you when something needs you.
          </p>
        )}
        {nudge.how === "menu" && (
          <p>
            Open your browser’s menu, then <strong>Add to Home screen</strong> or{" "}
            <strong>Install app</strong>. It opens like an app, one tap away.
          </p>
        )}
        {nudge.how === "prompt" && <p>It opens like an app, one tap away, with no browser bar.</p>}
      </div>
      <div className="nudge__actions">
        {nudge.how === "prompt" && (
          <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void install()}>
            Add to home screen
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            dismiss("install");
            setNudge(null);
          }}
        >
          {nudge.how === "prompt" ? "Not now" : "Got it"}
        </button>
      </div>
    </aside>
  );
}
