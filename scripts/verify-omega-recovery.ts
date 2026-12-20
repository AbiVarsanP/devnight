import * as omega from "@future-agi/omega-core";

for (const name of [
  "claimWaitingWorkflowRun",
  "saveClaimedWorkflowRun",
  "releaseWorkflowRunClaim",
  "forceReleaseWorkflowRunClaim",
  "workflowRunCheckpoint",
  "workflowRunCheckpointsThrough",
  "continueWorkflowRunRecord",
]) {
  console.log(`${name}:`, typeof omega[name]);
}
