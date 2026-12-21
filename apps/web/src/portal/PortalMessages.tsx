import { useEffect } from "react";
import type { PortalHome } from "@tavelle/contracts";
import { Composer, Thread, type About } from "../app/Conversation";
import {
  markPortalMessagesSeen,
  portalFileUrl,
  sendPortalMessage,
  uploadPortalDocument,
} from "../lib/api";
import { Screen, type Refresh } from "./shared";

export function PortalMessagesScreen({
  messages,
  updates,
  business,
  live,
  hasFiles,
  accessId,
  about,
  onClearAbout,
  onChanged,
  titleRef,
  onBack,
}: {
  messages: PortalHome["messages"];
  updates: NonNullable<PortalHome["updates"]>;
  business: string;
  live: boolean;
  hasFiles: boolean;
  accessId?: string;
  about: About | null;
  onClearAbout: () => void;
  onChanged?: Refresh;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
}) {
  const staffMsgCount = (messages ?? []).filter((m) => m.from === "staff").length;

  // Stamp incoming staff messages as seen while the customer is viewing Messages,
  // cancelling any pending 30-minute unseen SMS/email nudge.
  useEffect(() => {
    if (!accessId || !live || staffMsgCount === 0) return;
    void markPortalMessagesSeen(accessId);
  }, [accessId, live, staffMsgCount]);

  return (
    <Screen title="Messages" titleRef={titleRef} onBack={onBack}>
      <section className="frame chat" aria-label={`Your conversation with ${business}`}>
        <Thread
          messages={messages ?? []}
          notes={updates.map((u) => ({ ...u, label: `${business} · Update` }))}
          viewer="customer"
          staffName={business}
          fileHref={accessId ? (fileId) => portalFileUrl(accessId, fileId) : undefined}
          empty={
            <>
              <p className="thread__empty-title">Nothing said yet</p>
              <p>
                Ask {business} a question, tell them about a change you’d like, or send them a
                photo or file.
              </p>
            </>
          }
        />
        {messages !== null && (
          <Composer
            disabled={!live}
            placeholder={`Write to ${business}`}
            about={about}
            onClearAbout={onClearAbout}
            allowRequest
            upload={
              hasFiles && accessId
                ? async (file) => {
                    const res = await uploadPortalDocument(accessId, file);
                    return res.ok ? { id: res.data.id } : { error: res.error };
                  }
                : undefined
            }
            onSend={async (draft) => {
              if (!accessId) return;
              const res = await sendPortalMessage(accessId, draft);
              if (!res.ok) return `Your message wasn’t sent. ${res.error}`;
              await onChanged?.();
            }}
          />
        )}
      </section>
    </Screen>
  );
}
