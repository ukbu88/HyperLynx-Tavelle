import type { PortalHome } from "@tavelle/contracts";
import { Icon, formatDateTime } from "./ui";

/**
 * What a customer sees. Rendered by the customer portal and by the staff
 * preview from the same data, so the two cannot drift apart.
 */
export function PortalHomeView({ home }: { home: PortalHome }) {
  return (
    <div className="portal-home">
      <header className="portal-home__head">
        <h1 className="portal-home__title">{home.customer.name}</h1>
        <p className="portal-home__lede">
          Your account with {home.business.name}.
        </p>
      </header>

      <section className="frame" aria-labelledby="portal-updates">
        <div className="frame__head frame__head--plain">
          <h2 id="portal-updates" className="frame__title">
            Updates from {home.business.name}
          </h2>
        </div>
        {home.updates.length === 0 ? (
          <div className="frame__state">
            <p className="frame__state-title">No updates yet</p>
            <p>Anything {home.business.name} shares with you will appear here.</p>
          </div>
        ) : (
          <ol className="timeline">
            {home.updates.map((u) => (
              <li key={u.id} className="timeline__item">
                <time className="timeline__time num" dateTime={u.createdAt}>
                  {formatDateTime(u.createdAt)}
                </time>
                <p className="timeline__body">{u.body}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="frame" aria-labelledby="portal-people">
        <div className="frame__head frame__head--plain">
          <h2 id="portal-people" className="frame__title">
            People on your account
          </h2>
        </div>
        {home.contacts.length === 0 ? (
          <div className="frame__state">
            <p>No contacts are listed for your account yet.</p>
          </div>
        ) : (
          <ul className="contact-list">
            {home.contacts.map((ct, i) => (
              <li key={`${ct.name}-${i}`} className="contact">
                <div className="contact__main">
                  <span className="contact__name">
                    {ct.name}
                    {ct.isPrimary && <span className="tag">Primary</span>}
                  </span>
                  <span className="contact__links">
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
        )}
      </section>
    </div>
  );
}
