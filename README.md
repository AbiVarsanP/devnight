# DevNight – Autonomous Developer Maintenance Crew

**Your development team works while you sleep.**

DevNight is an autonomous developer-maintenance project built for the Future AGI × Sonar Hackathon. It uses Omega workflows to coordinate repository maintenance tasks, Tirion for guarded coding work, and persistent workflow state to support recovery after interruption.

## Project Goals

DevNight aims to:

- Discover repository issues and failed GitHub Actions workflows.
- Prioritize maintenance tasks and identify work requiring human review.
- Delegate eligible coding tasks to Tirion.
- Verify proposed changes with project quality checks.
- Persist workflow progress and recover eligible interrupted work.
- Produce structured session logs and maintenance reports.

## Architecture

The project is organized around five logical responsibilities:

1. **Repository Scout** – discovers repository issues and CI findings.
2. **Task Prioritizer** – classifies tasks by risk and suitability for automation.
3. **Coding Agent** – delegates approved coding work to Tirion.
4. **Quality Inspector** – checks proposed changes using available project checks.
5. **Morning Reporter** – assembles maintenance outcomes and items requiring attention.

Omega coordinates the workflow and its persistent execution state.

## Technology Stack

- Node.js 22+
- TypeScript
- Future AGI Omega Core, SDK and Memory
- Tirion CLI
- GitHub REST API
- Vitest
- Persistent local workflow and task state

## Requirements

- Node.js 22+
- npm
- Git
- Tirion CLI configured with a supported provider
- Access to a local target repository workspace

## Installation

```bash
git clone https://github.com/AbiVarsanP/devnight.git
cd devnight
npm install
```

## Configuration

Set these environment variables before starting DevNight:

| Variable | Required | Description |
|---|---|---|
| `DEVNIGHT_GITHUB_OWNER` | Yes | GitHub repository owner |
| `DEVNIGHT_GITHUB_REPO` | Yes | Target repository name |
| `DEVNIGHT_GITHUB_TOKEN` | No | Optional GitHub personal access token for authenticated API requests and higher rate limits |
| `DEVNIGHT_WORKSPACE` | Yes | Local path to the target repository |
| `DEVNIGHT_SCAN_INTERVAL_MS` | No | Interval between maintenance cycles; defaults to 300000 ms |

Example PowerShell configuration:

```powershell
$env:DEVNIGHT_GITHUB_OWNER = "your-owner"
$env:DEVNIGHT_GITHUB_REPO = "your-repository"
$env:DEVNIGHT_GITHUB_TOKEN = "your-github-token"
$env:DEVNIGHT_WORKSPACE = "C:\path\to\target-repository"
$env:DEVNIGHT_SCAN_INTERVAL_MS = "300000"
```

Never commit credentials, access tokens, or private configuration files.

## Development

Run tests:

```bash
npm test
```

Check TypeScript:

```bash
npm run typecheck
```

Build:

```bash
npm run build
```

Start in development mode:

```bash
npm run dev
```

Start the compiled application:

```bash
npm start
```

## Persistence and Recovery

DevNight uses persistent workflow-run storage, a tool journal, and a task ledger to track execution and recovery state.

The supervisor supports a configurable session duration, graceful shutdown handling, and repeated maintenance cycles. Eligible interrupted workflows can be recovered from saved state.

Runtime state is stored locally under `runs/` and excluded from Git.

## Safety Approach

- Tasks are classified before coding work is attempted.
- Risky or uncertain tasks can be routed for human review.
- Coding operations use a guarded workspace workflow.
- Automated verification is used before considering a task complete.
- The project does not automatically merge changes into the target repository.
- Runtime state and generated reports are kept out of source control.

## Current Status

The implementation includes the supervisor, repository discovery, task prioritization, Tirion integration, quality checks, task persistence, workflow recovery, and automated tests.

**Current verification:**
- 163 automated tests passed.
- TypeScript typechecking passed.
- Production build passed.

The six-hour unattended run completed with 69 successful supervisor cycles and zero cycle-level failures. Task-level outcomes were 0 completed, 7 failed, and 2 awaiting human approval due to execution limits and approval requirements.

Durable workflow recovery was demonstrated across separate Node.js processes: the workflow resumed from a persisted checkpoint without repeating the completed scout step.

SonarQube Cloud integration is implemented in CI. The main branch Quality Gate previously passed; a fresh analysis of the final integrated commit should be verified after merging.

## Hackathon Objective

The intended demonstration is an overnight-style maintenance session that discovers work, processes safe tasks, persists progress, recovers after interruption, and produces a report for human review.

DevNight is a hackathon project. Automated changes should be reviewed before acceptance into a protected branch.