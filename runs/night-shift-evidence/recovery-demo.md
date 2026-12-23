# DevNight — Durable Workflow Recovery Demonstration

## First process
- Command: node tests/recovery/recovery-test.mjs first
- Status: waiting
- Steps: input, scout
- Checkpoints: 2
- Persisted workflow ID: workflow_run_983e572d-f1ef-458a-9d4d-3121c03b57a0

## Second process
- Command: node tests/recovery/recovery-test.mjs resume
- Status: succeeded
- Steps: input, scout, reporter, final

## Event verification
- SCOUT_EXECUTED: 1
- REPORT_EXECUTED: 1

The workflow resumed from its durable Scout checkpoint in a separate
Node.js process. The event log confirms Scout was not executed twice.
