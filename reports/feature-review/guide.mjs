// Pure display conventions shared by the site and its offline checks.
export const sources = {
  teams: "https://learn.microsoft.com/en-us/officeupdates/teams-admin",
  powershell: "https://learn.microsoft.com/en-us/microsoftteams/teams-powershell-release-notes",
};

export function freshness(reviewedOn, asOf) {
  const days = (Date.parse(asOf) - Date.parse(reviewedOn)) / 86_400_000;
  return days < 0 ? "After reference date" : days <= 90 ? "Recent" : "Older";
}

export function newestFirst(a, b) {
  return b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
}

export function edition(row) {
  return row.source === "teams" ? "Teams" : row.version.endsWith("-preview") ? "Preview" : "GA";
}
