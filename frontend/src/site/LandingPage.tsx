import AppLink from "./AppLink";
import SiteIcon from "./SiteIcon";
import { LANDING_MESSAGES, LANGUAGE_NAMES } from "./messages";
import { LANGS, landingPath } from "./seo";
import type { Lang } from "./seo";

// The public landing page, rendered on the server (only AppLink runs in the browser).
export default function LandingPage({ lang }: { lang: Lang }) {
  const m = LANDING_MESSAGES[lang];
  return (
    <>
      <a className="lp-skip" href="#content">
        {m.skipToContent}
      </a>
      <header className="lp-header">
        <div className="lp-wrap lp-header-row">
          <a className="lp-brand" href={landingPath(lang)} aria-label="NoteSpark">
            <SiteIcon name="spark" size={26} className="lp-brand-icon" />
            <span>
              NoteSpark<span className="lp-brand-period">.</span>
            </span>
          </a>
          <nav className="lp-nav" aria-label={m.nav.label}>
            <AppLink href="/login" lang={lang} className="lp-link">
              {m.nav.login}
            </AppLink>
            <AppLink href="/register" lang={lang} className="lp-button lp-button-small">
              {m.nav.signup}
            </AppLink>
          </nav>
        </div>
      </header>

      <main id="content">
        <section className="lp-hero" aria-labelledby="lp-hero-title">
          <div className="lp-wrap lp-hero-grid">
            <div>
              <p className="lp-eyebrow">{m.hero.eyebrow}</p>
              <h1 id="lp-hero-title">
                {m.hero.titleLine1}
                <br />
                <span className="lp-accent">{m.hero.titleLine2}</span>
              </h1>
              <p className="lp-lead">{m.hero.lead}</p>
              <div className="lp-actions">
                <AppLink href="/register" lang={lang} className="lp-button">
                  {m.hero.signup}
                </AppLink>
                <AppLink href="/login" lang={lang} className="lp-button lp-button-ghost">
                  {m.hero.login}
                </AppLink>
              </div>
            </div>
            <div className="lp-flow" role="img" aria-label={m.hero.flowLabel}>
              <SiteIcon name="note" size={48} />
              <SiteIcon name="arrow" size={30} className="lp-flow-arrow" />
              <SiteIcon name="spark" size={48} className="lp-flow-spark" />
              <SiteIcon name="arrow" size={30} className="lp-flow-arrow" />
              <SiteIcon name="check" size={48} />
            </div>
          </div>
        </section>

        <section className="lp-section" aria-labelledby="lp-features-title">
          <div className="lp-wrap">
            <h2 id="lp-features-title">{m.features.title}</h2>
            <p className="lp-section-intro">{m.features.intro}</p>
            <ul className="lp-features">
              {m.features.items.map((item) => (
                <li key={item.icon} className="lp-card">
                  <span className="lp-card-icon">
                    <SiteIcon name={item.icon} />
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-section lp-section-alt" aria-labelledby="lp-audience-title">
          <div className="lp-wrap">
            <h2 id="lp-audience-title">{m.audience.title}</h2>
            <ul className="lp-audience">
              {m.audience.items.map((item) => (
                <li key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-section" aria-labelledby="lp-steps-title">
          <div className="lp-wrap">
            <h2 id="lp-steps-title">{m.steps.title}</h2>
            <ol className="lp-steps">
              {m.steps.items.map((item, i) => (
                <li key={item.title}>
                  <span className="lp-step-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-cta" aria-labelledby="lp-cta-title">
          <div className="lp-wrap">
            <h2 id="lp-cta-title">{m.cta.title}</h2>
            <p>{m.cta.text}</p>
            <div className="lp-actions">
              <AppLink href="/register" lang={lang} className="lp-button">
                {m.cta.signup}
              </AppLink>
              <AppLink href="/login" lang={lang} className="lp-link lp-link-light">
                {m.cta.login}
              </AppLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-row">
          <div>
            <p>{m.footer.tagline}</p>
            <p className="lp-muted">{m.footer.bootcamp}</p>
          </div>
          <nav aria-label={m.nav.languages}>
            <ul className="lp-languages">
              {LANGS.map((code) => (
                <li key={code}>
                  <a
                    href={landingPath(code)}
                    hrefLang={code}
                    lang={code}
                    aria-current={code === lang ? "page" : undefined}
                  >
                    {LANGUAGE_NAMES[code]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
    </>
  );
}
