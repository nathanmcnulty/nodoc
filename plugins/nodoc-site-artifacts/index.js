/**
 * Publishes machine-readable site artifacts and static operation previews:
 * per-specification OpenAPI JSON downloads, a catalog, a release manifest, the operation index,
 * and llms.txt. The specification tooling is ESM, so it is imported lazily.
 */
const fsp = require("fs/promises");
const path = require("path");
const { pathToFileURL } = require("url");
const { checkoutRevision } = require("./revision");
const logger = require("@docusaurus/logger").default;

module.exports = function nodocSiteArtifacts(context) {
  const revision = checkoutRevision(context.siteDir);
  return {
    name: "nodoc-site-artifacts",
    configureWebpack(_config, _isServer, { currentBundler }) {
      return {
        plugins: [new currentBundler.instance.DefinePlugin({
          __NODOC_REVISION__: JSON.stringify(revision),
        })],
      };
    },
    async postBuild({ outDir, siteConfig }) {
      const tools = await import(
        pathToFileURL(path.join(context.siteDir, "tools", "site-artifacts.mjs")).href
      );
      const specifications = await tools.loadSiteSpecifications();
      const operationIndex = await tools.buildOperationIndex(specifications);
      tools.assertOperationIndexShape(operationIndex);
      const { files } = tools.buildSiteArtifacts({
        revision,
        specifications,
        operationIndex,
        siteUrl: siteConfig.url,
        baseUrl: siteConfig.baseUrl,
      });
      if (revision && checkoutRevision(context.siteDir) !== revision) {
        throw new Error("Checkout changed during the release build.");
      }
      const { buildOperationPreviewFiles } = await import(
        pathToFileURL(path.join(context.siteDir, "tools", "operation-previews.mjs")).href
      );
      const previews = buildOperationPreviewFiles({ specifications, operationIndex, baseUrl: siteConfig.baseUrl });
      const { buildSearchDataFiles } = await import(
        pathToFileURL(path.join(context.siteDir, "tools", "operation-search-data.mjs")).href
      );
      const search = buildSearchDataFiles(operationIndex);
      const { buildFeatureArtifacts } = await import(
        pathToFileURL(path.join(context.siteDir, "tools", "feature-artifacts.mjs")).href
      );
      const features = buildFeatureArtifacts(siteConfig.url);
      for (const [relativePath, text] of [...files, ...previews, ...search, ...features]) {
        const target = path.join(outDir, ...relativePath.split("/"));
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, text, "utf8");
      }
      logger.info`[nodoc] number=${files.size} machine-readable site artifacts written`;
      logger.info`[nodoc] number=${previews.size} static operation previews written`;
    },
  };
};
