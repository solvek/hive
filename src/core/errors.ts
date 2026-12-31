export type ErrorCode = "not_found" | "invalid" | "conflict" | "forbidden" | "paused";

/** Every expected failure of a service. Web maps the code to a status, MCP to a short text. */
export class HiveError extends Error {
  override readonly name = "HiveError";
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
