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
  // Agent-driven source review: a strong reviewer model, distinct from the
  // drafter and from the coordinator that records acceptance, plus passing
  // deterministic code gates. No human review step is required.
  agentReview: Object.freeze({
    allowedModels: Object.freeze(["claude-opus-5.5", "claude-fable-5.2", "gpt-6.2-sol", "gpt-6.1-sol"]),
    allowedReasoning: Object.freeze(["high", "xhigh", "max"]),
  }),
});

const recorded = value => typeof value === "string" && value.trim().length > 0;

// Returns "offline" for the historical Luna review role, or "agent" for a
// recorded agent review. Throws when the review fits neither role.
export function sourceReviewRole(review) {
  const { offlineReview, agentReview } = portalDiscoveryModelPolicy;
  if (review?.model === offlineReview.model && offlineReview.allowedReasoning.includes(review.reasoning)) return "offline";
  if (agentReview.allowedModels.includes(review?.model) && agentReview.allowedReasoning.includes(review?.reasoning)
    && recorded(review.drafter) && review.drafter !== review.model && review.sanitized === true && review.completeEvidence === true) return "agent";
  throw new Error("Review does not match the offline or agent review role (agent reviews record a distinct drafter, sanitized and completeEvidence).");
}

// The coordinator acceptance is the configured orchestrator, or for agent
// reviews any recorded coordinator model other than the reviewer.
export function validateCoordinatorAcceptance(acceptance, review, role) {
  const { orchestrator } = portalDiscoveryModelPolicy;
  if (acceptance?.model === orchestrator.model && acceptance.reasoning === orchestrator.reasoning) return "orchestrator";
  if (role === "agent" && acceptance?.role === "agent-coordinator" && recorded(acceptance.model) && recorded(acceptance.reasoning)
    && acceptance.model !== review.model) return "agent-coordinator";
  throw new Error("Invalid or mismatched Sol acceptance");
}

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
