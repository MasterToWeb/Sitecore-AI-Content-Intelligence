/**
 * Runs once when the Next.js server starts. Validates configuration and logs problems
 * loudly, without crashing, so a misconfigured deployment is obvious in the logs.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { validateEnv } = await import("@/lib/server/env");
  const { logEvent } = await import("@/lib/server/log");

  const { errors, warnings } = validateEnv(process.env);
  for (const message of errors) logEvent("error", "config.invalid", { message });
  for (const message of warnings) logEvent("warn", "config.warning", { message });
  if (errors.length === 0) logEvent("info", "config.ok", { warnings: warnings.length });
}
