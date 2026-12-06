import Link from "@docusaurus/Link";
import { useBaseUrlUtils } from "@docusaurus/useBaseUrl";
import Layout from "@theme/Layout";
import Heading from "@theme/Heading";
import type { ReactElement } from "react";

import InlineCodeText from "../InlineCodeText";
import QualityMaturityBadge from "../QualityMaturityBadge";
import {
  accessModels,
  apiCatalog,
  checkedInCollectionsTreeUrl,
  launchStats,
  safeUsePrinciples,
  type ApiCatalogItem,
} from "../data/siteData";
import { operationSearchRoute } from "../utils/operation-preview-route.mjs";
import styles from "./index.module.css";

const apiCatalogByFamily = Array.from(
  apiCatalog.reduce((families, api) => {
    const familyEntries = families.get(api.family);

    if (familyEntries) {
      familyEntries.push(api);
    } else {
      families.set(api.family, [api]);
    }

    return families;
  }, new Map<string, typeof apiCatalog>()),
);

function HomepageHeader(): ReactElement {
  return (
    <header className={styles.heroBanner}>
      <div className="container">
        <p className={styles.eyebrow}>OpenAPI + Postman for internal portal APIs</p>
        <Heading as="h1" className={styles.heroTitle}>
          Documenting undocumented Microsoft portal APIs
        </Heading>
        <p className={styles.heroSubtitle}>
          Browse OpenAPI references and download matching Postman collections for
          Microsoft portals, including Defender XDR, Intune, Purview, and Entra.
        </p>
        <div className={styles.heroActions}>
          <a className="button button--primary button--lg" href="#api-catalog">
            Browse APIs
          </a>
          <Link className="button button--secondary button--lg" to="/getting-started">
            Getting started
          </Link>
        </div>
        <div className={styles.callout}>
          <strong>Use with care.</strong> These APIs are undocumented, unsupported
          by Microsoft, and may change without notice. Validate with read-only
          requests first and use non-production tenants for any write testing.
        </div>
      </div>
    </header>
  );
}

function CatalogActions({ api }: { api: ApiCatalogItem }): ReactElement {
  const browse = operationSearchRoute(api.specPath);
  const { withBaseUrl } = useBaseUrlUtils();
  return (
    <div className={styles.cardActions}>
      <Link
        className={`button button--primary ${styles.browseButton}`}
        to={browse ?? api.slug}
        aria-label={browse ? `Browse operations: ${api.title}` : `Browse spec: ${api.title}`}
      >
        {browse ? "Browse operations" : "Browse spec"}
      </Link>
      {browse && (
        <a
          className={styles.secondaryAction}
          href={withBaseUrl(api.slug)}
          aria-label={`Full API reference for ${api.title}`}
        >
          Full API reference
        </a>
      )}
      <a
        className={styles.secondaryAction}
        href={api.specSourceUrl}
        aria-label={`OpenAPI source for ${api.title}`}
      >
        OpenAPI source
      </a>
      <a
        className={styles.secondaryAction}
        href={api.collectionDownloadUrl}
        aria-label={`Download collection for ${api.title}`}
      >
        Download collection
      </a>
    </div>
  );
}

export default function Home(): ReactElement {
  return (
    <Layout
      title="nodoc | undocumented Microsoft portal APIs"
      description="OpenAPI specs and checked-in Postman collections for undocumented Microsoft portal APIs across Defender XDR, Exchange, Teams, Intune, M365 Admin, SharePoint, M365 Apps, Power Platform, Purview, Purview Portal, and Entra surfaces."
    >
      <HomepageHeader />
      <main>
        <section
          id="api-catalog"
          className={styles.catalogSection}
          aria-labelledby="api-catalog-heading"
          tabIndex={-1}
        >
          <div className="container">
            <div className={styles.sectionHeader}>
              <Heading as="h2" id="api-catalog-heading">
                API catalog
              </Heading>
              <p className={styles.catalogStats}>
                {launchStats.map(({ label, value }) => (
                  <span key={label}>
                    <strong>{value}</strong> {label}
                  </span>
                ))}
              </p>
              <div className={styles.catalogLinks}>
                <Link to="/operations">Search operations</Link>
                <Link to="/coverage">Review capture coverage</Link>
              </div>
            </div>
            {apiCatalogByFamily.map(([family, familyApis]) => (
              <div key={family} className={styles.familyGroup}>
                <div className={styles.familyHeader}>
                  <Heading as="h3" className={styles.familyTitle}>
                    {family}
                  </Heading>
                  <p>
                    {familyApis.length} published {familyApis.length === 1 ? "API" : "APIs"}
                  </p>
                </div>
                <div className={styles.cardGrid}>
                  {familyApis.map((api) => (
                    <article key={api.title} className={styles.apiCard}>
                      <div className={styles.apiCardHeader}>
                        <Heading as="h4" className={styles.apiTitle}>
                          {api.title}
                        </Heading>
                        <div className={styles.apiBadges}>
                          <span className={styles.operationsBadge}>
                            {api.operations} ops
                          </span>
                          <QualityMaturityBadge maturity={api.quality?.maturity} />
                        </div>
                      </div>
                      <p className={styles.apiSummary}>
                        <InlineCodeText text={api.summary} />
                      </p>
                      <CatalogActions api={api} />
                      <details className={styles.cardDetails}>
                        <summary aria-label={`Auth and coverage details for ${api.title}`}>
                          Auth and coverage details
                        </summary>
                        <dl className={styles.detailList}>
                          <div>
                            <dt>Auth</dt>
                            <dd>
                              <InlineCodeText text={api.authModel} />
                            </dd>
                          </div>
                          <div>
                            <dt>Base URL</dt>
                            <dd>
                              <code>{api.baseUrl}</code>
                            </dd>
                          </div>
                          <div>
                            <dt>Quality</dt>
                            <dd>
                              <InlineCodeText text={api.qualitySummary} />
                            </dd>
                          </div>
                        </dl>
                        <ul className={styles.highlightList}>
                          {api.highlights.map((highlight) => (
                            <li key={highlight}>
                              <InlineCodeText text={highlight} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    </article>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.sectionAlt}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <Heading as="h2">Access models</Heading>
              <p>
                The main usability difference between portals is how you obtain
                and preserve auth context.
              </p>
            </div>
            <div className={styles.modelGrid}>
              {accessModels.map((model) => (
                <article key={model.title} className={styles.modelCard}>
                  <Heading as="h3" className={styles.modelTitle}>
                    {model.title}
                  </Heading>
                  <p>
                    <InlineCodeText text={model.description} />
                  </p>
                  <p className={styles.modelPortals}>
                    <strong>Portals:</strong> {model.portals.join(", ")}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <Heading as="h2">Safe usage defaults</Heading>
              <p>
                If you are new to these APIs, start conservative and validate
                from the portal outward.
              </p>
            </div>
            <div className={styles.principlesGrid}>
              {safeUsePrinciples.map((principle) => (
                <div key={principle} className={styles.principleCard}>
                  <InlineCodeText text={principle} />
                </div>
              ))}
            </div>
            <div className={styles.resourceRow}>
              <Link className="button button--primary" to="/getting-started">
                Read launch guidance
              </Link>
              <a className="button button--secondary" href={checkedInCollectionsTreeUrl}>
                View checked-in collections
              </a>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
