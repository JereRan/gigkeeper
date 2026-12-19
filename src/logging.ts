import { ConfigurationError } from "./config.ts";
import { DatabaseError } from "./database.ts";

export function logError(context: string, error: unknown): void {
  if (error instanceof ConfigurationError || error instanceof DatabaseError) {
    console.error(`[GigKeeper] ${context}: ${error.message}`);
    return;
  }

  // Discord and network errors can contain request details. Log only the identifier.
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  const identifier = typeof code === "number" ||
    (typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(code))
    ? code
    : error instanceof Error ? error.constructor.name : "UnknownError";

  console.error(`[GigKeeper] ${context} (${identifier}).`);
}
