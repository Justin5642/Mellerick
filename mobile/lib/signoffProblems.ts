// What's missing on the sign-off form, said under the field it belongs to
// instead of in a pop-up (UX audit, Dec 2026). Pure, so the words are tested.

import type { CompletionPlan } from "./stageCompletion";

export interface SignoffProblems {
  name?: string;
  signature?: string;
  stage?: string;
}

export const NAME_MISSING = "Enter the customer's name.";
export const SIGNATURE_MISSING = "Ask the customer to sign in the box, then tap Confirm.";
export const STAGES_STILL_LOADING = "Still checking the job's stages — try again in a moment.";

/** Under the customer's name. */
export function customerSignoffProblems(signerName: string): SignoffProblems {
  return signerName.trim() ? {} : { name: NAME_MISSING };
}

/** Under the stages: still loading, or the plan's own reason (e.g. no stage ticked). */
export function stageProblem(stagesLoading: boolean, plan: CompletionPlan): string | null {
  if (stagesLoading) return STAGES_STILL_LOADING;
  return plan.ok ? null : plan.problem;
}
