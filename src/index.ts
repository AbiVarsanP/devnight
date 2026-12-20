import { loadConfig } from "./config/env.js";
import { runSupervisor } from "./supervisor.js";

async function main(): Promise<void> {
  console.log("DevNight - Autonomous Developer Maintenance Crew");

  const config = loadConfig();

  await runSupervisor(config);
}

main().catch((error: unknown) => {
  console.error("\nDevNight supervisor failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
