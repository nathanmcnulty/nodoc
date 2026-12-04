const namePattern = /^[A-Za-z][A-Za-z0-9_]*$/u;
const placeholderPattern = /\$\{([^}]+)\}/gu;

export function validateVariableBindings(bindings) {
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)
      || Object.entries(bindings).some(([name, value]) => !namePattern.test(name)
        || typeof value !== "string" || !value.trim() || /[\u0000-\u001f\u007f]|\$\{/u.test(value))) {
    throw new Error("Recipe variables must be named, non-empty strings without controls or nested templates.");
  }
  return bindings;
}

export function recipeVariables(recipe, cliVariables = []) {
  const defaults = recipe.variables ?? {};
  validateVariableBindings(defaults);
  const declared = new Set([
    ...Object.keys(defaults),
    ...Array.from(JSON.stringify(recipe).matchAll(placeholderPattern), match => match[1]),
    // TenantId also binds the selected browser tenant without appearing in a URL.
    "TenantId",
  ]);
  if ([...declared].some(name => !namePattern.test(name))) throw new Error("Invalid recipe variable declaration.");
  const variables = { ...defaults };
  const seen = new Set();
  for (const specification of cliVariables) {
    const separator = typeof specification === "string" ? specification.indexOf("=") : -1;
    if (separator <= 0) throw new Error("Invalid --var; use NAME=VALUE.");
    const name = specification.slice(0, separator).trim();
    if (!declared.has(name)) throw new Error(`Undeclared recipe variable ${JSON.stringify(name)}.`);
    if (seen.has(name)) throw new Error(`Duplicate ${name} bindings are not allowed.`);
    seen.add(name);
    variables[name] = specification.slice(separator + 1);
  }
  return validateVariableBindings(variables);
}

export function expandRecipeVariables(value, variables) {
  if (typeof value === "string") {
    return value.replace(placeholderPattern, (_match, name) => {
      if (!Object.hasOwn(variables, name)) throw new Error(`Recipe variable ${JSON.stringify(name)} was not provided.`);
      return variables[name];
    });
  }
  if (Array.isArray(value)) return value.map(entry => expandRecipeVariables(entry, variables));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expandRecipeVariables(entry, variables)]));
  }
  return value;
}

export function resolveRecipeVariables(source, cliVariables = []) {
  const variables = recipeVariables(source, cliVariables);
  const root = String(source.url ?? "");
  const rootHost = /^https:\/\/([^/?#]+)/u.exec(root)?.[1];
  const checkHost = (template, actual) => {
    if (!template.includes("${")) {
      if (template.toLowerCase() !== actual.toLowerCase()) throw new Error("Recipe variable changed an approved host.");
      return;
    }
    // Only a DNS-label substitution before a fixed suffix can vary an authority.
    if (!/\.[a-z0-9-]+\.[a-z]+$/iu.test(template)) throw new Error("Variable hosts require a fixed approved DNS suffix.");
    const expected = template.replace(placeholderPattern, (_match, name) => {
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(variables[name] ?? "")) {
        throw new Error("Host variables must be single DNS labels.");
      }
      return variables[name];
    });
    if (expected.split(".").some(label => label.length > 63)) throw new Error("Resolved host contains an oversized DNS label.");
    if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error("Recipe variable changed an approved host.");
  };
  const inspect = (value, key = "") => {
    if (Array.isArray(value)) return value.forEach(entry => inspect(entry, key));
    if (value && typeof value === "object") {
      for (const [name, entry] of Object.entries(value)) {
        if (name !== "variables") inspect(entry, name);
      }
      return;
    }
    if (typeof value !== "string" || !value.includes("${")) return;
    const resolved = expandRecipeVariables(value, variables);
    if (key === "matchHosts") checkHost(value, resolved);
    const fullUrl = /^(?:navigate=)?\$\{([^}]+)\}$/u.exec(value);
    const urlTemplate = /^(?:navigate=)?https:\/\/([^/?#]+)/u.exec(value);
    if (fullUrl && /^(?:navigate=)?https:/iu.test(resolved)) {
      if (!rootHost || root.includes("${")) throw new Error("Whole URL variables require a literal approved recipe root.");
      const url = new URL(resolved.replace(/^navigate=/u, ""));
      if (url.protocol !== "https:" || url.username || url.password || url.origin !== new URL(root).origin) {
        throw new Error("Whole URL variable must stay on the approved HTTPS origin.");
      }
      return;
    }
    for (const [, name] of value.matchAll(placeholderPattern)) {
      if (!/^[A-Za-z0-9_.@:-]+$/u.test(variables[name]) || variables[name] === "." || variables[name] === "..") {
        throw new Error(`Recipe variable ${JSON.stringify(name)} must be a scalar identifier, not URL or selector syntax.`);
      }
    }
    if (urlTemplate) {
      const url = new URL(resolved.replace(/^navigate=/u, ""));
      checkHost(urlTemplate[1], url.host);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Unsafe templated recipe URL.");
    }
  };
  inspect(source);
  return { recipe: expandRecipeVariables(source, variables), variables };
}
