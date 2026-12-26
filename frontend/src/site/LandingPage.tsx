import AppLink from "./AppLink";
import HeroPreview from "./HeroPreview";
import MiniDemo from "./MiniDemo";
import ScrollReveal from "./ScrollReveal";
import SiteIcon from "./SiteIcon";
import Tabs from "./Tabs";
import { CalendarPreview, DashboardPreview, NotesPreview, TasksPreview, TeamPreview } from "./FeaturePreviews";
import { LANDING_MESSAGES, LANGUAGE_NAMES } from "./messages";
import { LANGS, landingPath } from "./seo";
import type { Lang } from "./seo";
import { structuredDataJson } from "./structuredData";

// The public landing page. Rendered on the server, all text included; the client components
// (HeroPreview, MiniDemo, Tabs, ScrollReveal, AppLink) only add interaction.
export default function LandingPage({ lang }: { lang: Lang }) {
  const m = LANDING_MESSAGES[lang];
  const f = m.features;
  const previews = { notes: NotesPreview, tasks: TasksPreview, calendar: CalendarPreview, dashboard: DashboardPreview, team: TeamPreview };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredDataJson(lang) }} />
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
            <a className="lp-link lp-nav-section" href="#demo">
              {m.nav.demo}
            </a>
            <a className="lp-link lp-nav-section" href="#features">
              {m.nav.features}
            </a>
            <a className="lp-link lp-nav-section" href="#faq">
              {m.nav.faq}
            </a>
            <AppLink href="/login" lang={lang} className="lp-link lp-nav-login">
              {m.nav.login}
            </AppLink>
            <AppLink href="/register" lang={lang} className="lp-button lp-button-small">
              {m.nav.tryFree}
            </AppLink>
          </nav>
        </div>
      </header>

      <main id="content">
        {/* Hero */}
        <section className="lp-hero" aria-labelledby="lp-hero-title">
          <div className="lp-hero-glow" aria-hidden="true" />
          <div className="lp-wrap lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="lp-eyebrow">{m.hero.eyebrow}</p>
              <h1 id="lp-hero-title">
                {m.hero.titleLine1}
                <br />
                <span className="lp-accent">{m.hero.titleLine2}</span>
              </h1>
              <p className="lp-lead">{m.hero.lead}</p>
              <div className="lp-actions">
                <AppLink href="/register" lang={lang} className="lp-button lp-button-big">
                  {m.hero.tryFree}
                  <SiteIcon name="arrow" size={20} className="lp-arrow" />
                </AppLink>
                <AppLink href="/login" lang={lang} className="lp-button lp-button-ghost">
                  {m.hero.login}
                </AppLink>
              </div>
              <p className="lp-reassure">{m.hero.reassurance}</p>
            </div>
            <HeroPreview m={m.hero.preview} />
          </div>
        </section>

        {/* Interactive demo */}
        <section id="demo" className="lp-section" aria-labelledby="lp-demo-title">
          <div className="lp-wrap" data-reveal>
            <p className="lp-kicker">{m.demo.eyebrow}</p>
            <h2 id="lp-demo-title">{m.demo.title}</h2>
            <p className="lp-section-intro">{m.demo.intro}</p>
            <MiniDemo m={m.demo} />
          </div>
        </section>

        {/* Before / after */}
        <section className="lp-section lp-section-alt" aria-labelledby="lp-ba-title">
          <div className="lp-wrap" data-reveal>
            <h2 id="lp-ba-title">{m.beforeAfter.title}</h2>
            <p className="lp-section-intro">{m.beforeAfter.intro}</p>
            <div className="lp-ba">
              <figure className="lp-ba-card lp-ba-before">
                <span className="lp-ba-label">{m.beforeAfter.beforeLabel}</span>
                <div className="lp-ba-tabs">
                  {m.beforeAfter.beforeTabs.map((tab) => (
                    <span key={tab}>{tab}</span>
                  ))}
                </div>
                <div className="lp-ba-mess">
                  {m.beforeAfter.beforeStickies.map((s, i) => (
                    <span key={s} className={`lp-sticky lp-sticky-${i}`}>
                      {s}
                    </span>
                  ))}
                </div>
                <figcaption>{m.beforeAfter.beforeCaption}</figcaption>
              </figure>
              <span className="lp-ba-arrow" aria-hidden="true">
                <SiteIcon name="arrow" size={28} />
              </span>
              <figure className="lp-ba-card lp-ba-after">
                <span className="lp-ba-label">{m.beforeAfter.afterLabel}</span>
                <div className="lp-ba-workspace">
                  <p className="lp-ba-note">
                    <SiteIcon name="note" size={16} />
                    {m.beforeAfter.afterNote}
                  </p>
                  <p className="lp-ba-takeaway">
                    <SiteIcon name="spark" size={15} />
                    {m.beforeAfter.afterTakeaway}
                  </p>
                  <ul className="lp-ba-tasks">
                    {m.beforeAfter.afterTasks.map((t, i) => (
                      <li key={t} className={i === 0 ? "is-done" : undefined}>
                        <span className="lp-mt-box" aria-hidden="true">
                          {i === 0 && (
                            <svg viewBox="0 0 24 24" width="12" height="12">
                              <path d="m6 12.5 4 4 8-9" />
                            </svg>
                          )}
                        </span>
                        {t}
                      </li>
                    ))}
                  </ul>
                  <p className="lp-ba-cal">
                    <SiteIcon name="calendar" size={15} />
                    {m.beforeAfter.afterCalendar}
                  </p>
                </div>
                <figcaption>{m.beforeAfter.afterCaption}</figcaption>
              </figure>
            </div>
          </div>
        </section>

        {/* Feature tabs */}
        <section id="features" className="lp-section" aria-labelledby="lp-features-title">
          <div className="lp-wrap" data-reveal>
            <p className="lp-kicker">{f.eyebrow}</p>
            <h2 id="lp-features-title">{f.title}</h2>
            <p className="lp-section-intro">{f.intro}</p>
            <Tabs
              label={f.tabsLabel}
              className="lp-feature-tabs"
              tabs={f.tabs.map((t) => ({ id: t.id, label: t.label, icon: <SiteIcon name={t.icon} size={18} /> }))}
              panels={f.tabs.map((t) => {
                const Preview = previews[t.id];
                return (
                  <div className="lp-feature" key={t.id}>
                    <div className="lp-feature-text">
                      <h3>{t.title}</h3>
                      <ul className="lp-checklist">
                        {t.points.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    </div>
                    <Preview f={f} />
                  </div>
                );
              })}
            />
          </div>
        </section>

        {/* Who is it for */}
        <section className="lp-section lp-section-alt" aria-labelledby="lp-audience-title">
          <div className="lp-wrap" data-reveal>
            <h2 id="lp-audience-title">{m.audience.title}</h2>
            <p className="lp-section-intro">{m.audience.intro}</p>
            <Tabs
              label={m.audience.tabsLabel}
              className="lp-audience-tabs"
              tabs={m.audience.items.map((a) => ({ id: a.id, label: a.label }))}
              panels={m.audience.items.map((a) => (
                <div className="lp-scenario" key={a.id}>
                  <div>
                    <h3>{a.scenarioTitle}</h3>
                    <p>{a.scenario}</p>
                  </div>
                  <ul className="lp-checklist">
                    {a.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              ))}
            />
          </div>
        </section>

        {/* How it works */}
        <section className="lp-section" aria-labelledby="lp-steps-title">
          <div className="lp-wrap">
            <h2 id="lp-steps-title">{m.steps.title}</h2>
            <ol className="lp-steps" data-reveal>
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

        {/* Coming next */}
        <section className="lp-section lp-section-alt" aria-labelledby="lp-next-title">
          <div className="lp-wrap" data-reveal>
            <h2 id="lp-next-title">{m.next.title}</h2>
            <p className="lp-section-intro">{m.next.intro}</p>
            <ul className="lp-next">
              {m.next.items.map((item) => (
                <li key={item.title}>
                  <span className="lp-badge lp-badge-soon">
                    <SiteIcon name="clock" size={14} />
                    {m.next.badge}
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="lp-section" aria-labelledby="lp-faq-title">
          <div className="lp-wrap lp-faq-wrap" data-reveal>
            <h2 id="lp-faq-title">{m.faq.title}</h2>
            <div className="lp-faq">
              {m.faq.items.map((item) => (
                <details key={item.q}>
                  <summary>
                    {item.q}
                    <SiteIcon name="plus" size={20} className="lp-faq-icon" />
                  </summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section className="lp-cta" aria-labelledby="lp-cta-title">
          <div className="lp-wrap" data-reveal>
            <h2 id="lp-cta-title">{m.cta.title}</h2>
            <p>{m.cta.text}</p>
            <div className="lp-actions">
              <AppLink href="/register" lang={lang} className="lp-button lp-button-big">
                {m.cta.tryFree}
                <SiteIcon name="arrow" size={20} className="lp-arrow" />
              </AppLink>
              <AppLink href="/login" lang={lang} className="lp-link lp-link-light">
                {m.cta.login}
              </AppLink>
            </div>
            <p className="lp-reassure">{m.cta.reassurance}</p>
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
                  <a href={landingPath(code)} hrefLang={code} lang={code} aria-current={code === lang ? "page" : undefined}>
                    {LANGUAGE_NAMES[code]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
      <ScrollReveal />
    </>
  );
}
