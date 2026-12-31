/** The session that holds a batch, as its row stores it. */
import { z } from "zod";
import type { SessionInfo } from "../core/types.js";

const SessionAttrsSchema = z.record(z.string(), z.string());

export interface SessionRow {
  session_name: string | null;
  harness: string | null;
  version: string | null;
  session_attrs: unknown;
}

export function sessionOf(row: SessionRow): SessionInfo {
  return {
    name: row.session_name ?? "",
    harness: row.harness ?? "",
    version: row.version ?? "",
    attrs: SessionAttrsSchema.parse(row.session_attrs),
  };
}
