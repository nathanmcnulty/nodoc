export const portalDiscoveryModelPolicy = Object.freeze({
  orchestrator: Object.freeze({
    model: "gpt-6.1-sol",
    reasoning: "medium",
  }),
  capture: Object.freeze({
    model: "gpt-6-luna",
    reasoning: "low",
  }),
  offlineReview: Object.freeze({
    allowedReasoning: Object.freeze(["xhigh", "max"]),
    model: "gpt-6-luna",
    reasoning: "xhigh",
  }),
  // Automated approval renewal/retirement gate. The reviewer must be one of
  // these higher-quality models and must differ from the packet author.
  approvalReview: Object.freeze({
    gate: "automated-agent-review-v1",
    models: Object.freeze(["claude-opus-5.5", "gpt-6.2-sol", "gpt-6.1-sol"]),
    allowedReasoning: Object.freeze(["xhigh", "max"]),
    maxRenewalDays: 35,
  }),
});

export function validateOfflineReviewReasoning(reasoning) {
  if (!portalDiscoveryModelPolicy.offlineReview.allowedReasoning.includes(reasoning)) {
    throw new Error("Offline review reasoning must be xhigh or max.");
  }
  return reasoning;
}

// Retained approvals record what actually ran. Current assignment defaults are
// not an allowlist for historical evidence, nor proof of evidence quality.
export function validateReviewAttribution(approval) {
  for (const field of ["workerModel", "workerReasoning"]) {
    if (typeof approval?.[field] !== "string" || !approval[field].trim()) {
      throw new Error(`Review approval requires recorded ${field}.`);
    }
  }
  return approval;
}
