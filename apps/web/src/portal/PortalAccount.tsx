import type { PortalHome } from "@tavelle/contracts";
import { Icon, Progress } from "../app/ui";
import { PortalStep } from "./PortalSteps";
import { Screen, type Refresh } from "./shared";

export function PortalAccountScreen({
  home,
  business,
  accessId,
  onChanged,
  titleRef,
  onBack,
}: {
  home: PortalHome;
  business: string;
  accessId?: string;
  onChanged?: Refresh;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
}) {
  const steps = home.onboarding?.steps ?? [];
  const hasPeople = Boolean(home.contacts && home.contacts.length > 0);
  const hasSteps = steps.length > 0;

  return (
    <Screen title="Your account" titleRef={titleRef} onBack={onBack}>
      {hasPeople && home.contacts && (
        <section className="frame" aria-labelledby="portal-people">
          <div className="frame__head">
            <h2 id="portal-people" className="frame__title">
              People on your account
            </h2>
          </div>
          <ul className="contact-list">
            {home.contacts.map((ct, i) => (
              <li key={`${ct.name}-${i}`} className="contact">
                <div className="contact__main">
                  <span className="contact__name">
                    {ct.name}
                    {ct.isPrimary && <span className="tag">Primary</span>}
                  </span>
                  <span className="contact__links contact__links--stacked">
                    {ct.email && (
                      <span className="contact__link">
                        <Icon name="mail" />
                        {ct.email}
                      </span>
                    )}
                    {ct.phone && (
                      <span className="contact__link">
                        <Icon name="phone" />
                        {ct.phone}
                      </span>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasSteps && home.onboarding && (
        <section className="frame" aria-labelledby="portal-steps">
          <div className="frame__head">
            <h2 id="portal-steps" className="frame__title">
              Getting set up
            </h2>
          </div>
          <div className="portal-home__block">
            <Progress done={home.onboarding.done} total={home.onboarding.total} label="Progress" />
          </div>
          <ul className="steps steps--ruled">
            {steps.map((s) => (
              <PortalStep key={s.id} step={s} accessId={accessId} onChanged={onChanged} business={business} />
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}
