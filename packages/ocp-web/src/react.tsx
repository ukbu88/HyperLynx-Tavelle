import { useEffect, useRef } from "react";
import { createOcpClient } from "./client.js";
import type { OcpClient, OcpClientConfig } from "./types.js";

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
    // Intentionally initialize once per endpoint/version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.endpoint, config.siteKey, config.siteVersion]);

  useEffect(() => {
    if (!clientRef.current || !pathname) return;
    if (lastPathRef.current === pathname) return;
    lastPathRef.current = pathname;
    clientRef.current.trackPageview(pathname);
  }, [pathname]);

  return null;
}
