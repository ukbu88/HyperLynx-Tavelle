import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import type { PublicAgreement } from "@tavelle/contracts";
import {
  fetchPublicAgreement,
  publicAgreementFileUrl,
  respondToPublicAgreement,
} from "../lib/api";
import {
  AgreementSigningView,
  type AgreementSignSubmission,
} from "../portal/AgreementSigningView";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";
import "../app/app.css";

/**
 * Unauthenticated shareable signing page (`/sign/:token`) so leads can review
 * an agreement, fill in their business details, draw their signature, and
 * download the automatically generated signed PDF without needing a portal login.
 */
export function PublicAgreementPage() {
  const { token = "" } = useParams();
  const [item, setItem] = useState<PublicAgreement | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useAmbient(2);

  const load = useCallback(async () => {
    if (!token) return setMissing(true);
    setError(null);
    const res = await fetchPublicAgreement(token);
    if (res.ok) setItem(res.data.agreement);
    else if (res.status === 404) setMissing(true);
    else setError(res.error);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSubmit(input: AgreementSignSubmission): Promise<string | null> {
    const res = await respondToPublicAgreement(token, input);
    if (!res.ok) return res.error;
    await load();
    return null;
  }

  if (missing) {
    return (
      <Splash>
        <h1 className="splash__title">Agreement not found</h1>
        <p>This signing link may have been withdrawn or is out of date.</p>
      </Splash>
    );
  }

  if (error && !item) {
    return (
      <Splash>
        <p>Couldn’t load this agreement. {error}</p>
        <button type="button" className="btn btn--primary" onClick={() => void load()}>
          Try again
        </button>
      </Splash>
    );
  }

  if (!item) return <Splash>Loading agreement…</Splash>;

  return (
    <div className="portal">
      <header className="portal__bar">
        <div className="portal__brand">
          <span className="tavelle-mark" aria-hidden="true" />
          <span className="portal__business">{item.businessName}</span>
          <span className="tag num">{item.agreement.ref}</span>
        </div>
        <span className="portal__email">Prepared for {item.customerName}</span>
      </header>
      <main className="portal__main">
        <section className="frame agree__page-card">
          <AgreementSigningView
            agreement={item.agreement}
            status={item.status}
            businessName={item.businessName}
            respondedByName={item.respondedByName}
            respondedAt={item.respondedAt}
            responseNote={item.responseNote}
            signedName={item.signedName}
            fileName={item.file?.name ?? null}
            downloadUrl={item.file ? publicAgreementFileUrl(token, false) : null}
            previewUrl={item.file ? publicAgreementFileUrl(token, true) : null}
            onSubmit={onSubmit}
          />
        </section>
      </main>
    </div>
  );
}
