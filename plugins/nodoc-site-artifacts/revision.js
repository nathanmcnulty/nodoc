const { execFileSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

// GitHub can check out a different ref from GITHUB_SHA. Cloudflare build
// variables can also outlive a checkout (e.g. CI testing an unpacked archive).
// Only bind links when this site's own checkout supplies a clean commit.
function checkoutRevision(siteDir, git = execFileSync) {
  if (!existsSync(path.join(siteDir, ".git"))) return null;
  try {
    const status = git("git", ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "--untracked-files=normal"], {
      cwd: siteDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    });
    if (status.split("\n").some(line => line && !line.startsWith("# "))) return null;
    return /^# branch\.oid ([a-f0-9]{40})$/mu.exec(status)?.[1] ?? null;
  } catch {
    return null;
  }
}

module.exports = { checkoutRevision };
