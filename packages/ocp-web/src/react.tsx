import { useCallback, useEffect, useRef, useState } from "react";
import { createOcpClient, getActiveOcpClient } from "./client.js";
import { isTrackingAllowed, writeStoredConsent } from "./privacy.js";
import type { OcpClient, OcpClientConfig, OcpConsentMode } from "./types.js";

/**
 * Thin optional React component for Next.js / SPA websites using @hyperlynx/ocp-web.
 */
export function OcpTracker({
  config,
  pathname,
  onClientReady,
}: {
  config: OcpClientConfig;
  pathname: string;
  onClientReady?: (client: OcpClient) => void;
}) {
  const clientRef = useRef<OcpClient | null>(null);
  const lastPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!config.endpoint?.trim()) return;
    const client = createOcpClient(config);
    clientRef.current = client;
    client.start();
    onClientReady?.(client);
    return () => {
      client.stop();
      clientRef.current = null;
    };
    // Intentionally initialize once per endpoint/key/version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.endpoint, config.siteKey, config.siteVersion]);

  useEffect(() => {
    if (!clientRef.current || !pathname) return;
    if (!clientRef.current.isTrackingEnabled()) return;
    if (lastPathRef.current === pathname) return;
    lastPathRef.current = pathname;
    clientRef.current.trackPageview(pathname);
  }, [pathname]);

  return null;
}

/**
 * React hook exposing OCP consent state and opt-in/opt-out actions.
 * Works even before or without an active tracker instance (writes to storage + in-memory fallback).
 */
export function useOcpConsent(
  opts: { consentMode?: OcpConsentMode; respectGpc?: boolean } = {},
) {
  const consentMode = opts.consentMode ?? "notice_opt_out";
  const respectGpc = opts.respectGpc ?? true;

  const [trackingEnabled, setTrackingEnabled] = useState<boolean>(() =>
    typeof window === "undefined" ? consentMode === "notice_opt_out" : isTrackingAllowed(consentMode, respectGpc),
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    setTrackingEnabled(isTrackingAllowed(consentMode, respectGpc));
  }, [consentMode, respectGpc]);

  const setConsent = useCallback(
    (granted: boolean) => {
      const active = getActiveOcpClient();
      if (active) {
        active.setConsent(granted);
      } else {
        writeStoredConsent(granted);
      }
      setTrackingEnabled(isTrackingAllowed(consentMode, respectGpc));
    },
    [consentMode, respectGpc],
  );

  const optOut = useCallback(() => setConsent(false), [setConsent]);
  const optIn = useCallback(() => setConsent(true), [setConsent]);

  return { trackingEnabled, setConsent, optOut, optIn };
}
