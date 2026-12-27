importScripts('portal-config.js');

// Store intercepted request bodies with a 5-minute TTL
const requestBodyMap = new Map();
const BODY_TTL_MS = 5 * 60 * 1000;

function pruneExpiredBodies() {
  const now = Date.now();
  for (const [key, entry] of requestBodyMap) {
    if (now - entry.timestamp > BODY_TTL_MS) {
      requestBodyMap.delete(key);
    }
  }
}

// Prune every 60 seconds
setInterval(pruneExpiredBodies, 60_000);

function matchesPortalHost(portal, hostname) {
  const hostnames = portal.hostnames || (portal.hostname ? [portal.hostname] : []);
  if (hostnames.includes(hostname)) {
    return true;
  }

  const hostnameSuffixes = portal.hostnameSuffixes || [];
  return hostnameSuffixes.some(suffix => hostname.endsWith(suffix));
}

function isTrackedUrl(url) {
  try {
    const parsed = new URL(url);
    return portalConfig.some(portal =>
      matchesPortalHost(portal, parsed.hostname) &&
      portal.pathPrefixes.some(prefix => parsed.pathname.startsWith(prefix))
    );
  } catch {
    return false;
  }
}

// Intercept request bodies for tracked URLs
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!isTrackedUrl(details.url)) {
      return;
    }

    if (details.requestBody) {
      const body = {};
      if (details.requestBody.raw) {
        try {
          const decoder = new TextDecoder('utf-8');
          const parts = details.requestBody.raw.map(part => {
            if (part.bytes) {
              return decoder.decode(part.bytes);
            }
            return '';
          });
          body.raw = parts.join('');
        } catch {
          body.raw = '[binary data]';
        }
      }
      if (details.requestBody.formData) {
        body.formData = details.requestBody.formData;
      }
      requestBodyMap.set(details.requestId, {
        body,
        timestamp: Date.now()
      });
    }
  },
  { urls: portalConfig.flatMap(p => p.urlPatterns) },
  ['requestBody']
);

// Handle messages from the DevTools panel
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_REQUEST_BODY') {
    const entry = requestBodyMap.get(message.requestId);
    sendResponse({ body: entry ? entry.body : null });
    return true;
  }

  if (message.type === 'GET_COOKIE') {
    chrome.cookies.getAll({ domain: message.domain }, (cookies) => {
      if (message.name) {
        const cookie = cookies.find(c => c.name === message.name);
        sendResponse({ cookie: cookie ? cookie.value : null });
      } else {
        sendResponse({ cookies });
      }
    });
    return true;
  }

  if (message.type === 'GET_PORTAL_CONFIG') {
    sendResponse({ portalConfig });
    return true;
  }
});
