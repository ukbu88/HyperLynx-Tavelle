import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./shell/shell.css";

// Staff and customers keep different things on their home screen: each opens
// where that person works. Set before anything renders, so "Add to Home Screen"
// always sees the right one.
const manifest = document.getElementById("app-manifest");
if (manifest instanceof HTMLLinkElement) {
  manifest.href = location.pathname.startsWith("/app") ? "/app.webmanifest" : "/portal.webmanifest";
}

// The background worker: an offline screen, and notifications.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element #root not found");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
