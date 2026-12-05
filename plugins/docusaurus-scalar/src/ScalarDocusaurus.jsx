import BrowserOnly from "@docusaurus/BrowserOnly";
import ErrorBoundary from "@docusaurus/ErrorBoundary";
import Layout from "@theme/Layout";
import React, { Suspense, useMemo, useState } from "react";

import "@scalar/api-reference-react/style.css";
import "./theme.css";

const ScalarDocusaurus = ({ configuration }) => {
  const [attempt, setAttempt] = useState(0);
  const LazyApiReference = useMemo(() => React.lazy(async () => {
    const [{ ApiReferenceReact }, { default: loadedConfiguration }] = await Promise.all([
      import("@scalar/api-reference-react"),
      configuration.load(),
    ]);
    if (loadedConfiguration?.content === undefined) {
      throw new Error("API reference data is unavailable.");
    }
    return { default: () => <ApiReferenceReact configuration={loadedConfiguration} /> };
  }), [configuration, attempt]);

  const title = configuration.title || "API reference";
  const loading = (
    <main className="container nodoc-reference-status">
      <h1>{title}</h1>
      <p role="status">Loading API reference…</p>
    </main>
  );

  return (
    <Layout
      title={title}
      description={configuration.description}
    >
      <ErrorBoundary fallback={({ tryAgain }) => (
        <main className="container nodoc-reference-status">
          <h1>{title}</h1>
          <p role="alert">Unable to display this API reference.</p>
          <div className="nodoc-reference-status__actions">
            <button className="button button--primary" type="button" onClick={() => {
              setAttempt((value) => value + 1);
              tryAgain();
            }}>Try again</button>
            <button className="button button--secondary" type="button" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
        </main>
      )}>
        <BrowserOnly fallback={loading}>
          {() => (
            <Suspense fallback={loading}>
              <LazyApiReference />
            </Suspense>
          )}
        </BrowserOnly>
      </ErrorBoundary>
    </Layout>
  );
};

export default ScalarDocusaurus;
