/** Applying status and attribute changes to many refs at once. */
import { HiveError } from "../core/errors.js";
import { mergeRanges, pageTotal } from "../core/ranges.js";
import { formatRef } from "../core/refs.js";
import type { Ref } from "../core/types.js";
import { setAttrs } from "./attrs.js";
import { MAX_WRITE_VOLUME } from "./common.js";
import type { ApplyChanges, Change } from "./contract.js";
import { changeStatus } from "./pages.js";
import { recordTrend } from "./trend.js";

/** The most changes one call may hold. */
export const MAX_CHANGES = 1000;

/** Pages a ref names by its ranges; a project or a chapter names none. */
function namedPages(ref: Ref): number {
  return "ranges" in ref ? pageTotal(mergeRanges(ref.ranges)) : 0;
}

/** The limit of one attribute write holds for the whole call too. */
function checkVolume(changes: readonly Change[]): void {
  let volume = 0;
  for (const { ref, attrs = {} } of changes) {
    const length = Object.values(attrs).reduce((sum, value) => sum + (value?.length ?? 0), 0);
    volume += length * Math.max(1, namedPages(ref));
  }
  if (volume > MAX_WRITE_VOLUME) {
    throw new HiveError("invalid", `A call may write at most ${String(MAX_WRITE_VOLUME)} characters on all its pages`);
  }
}

export const applyChanges: ApplyChanges = async (db, actor, changes) => {
  if (changes.length === 0 || changes.length > MAX_CHANGES) {
    throw new HiveError("invalid", `A call takes 1 to ${String(MAX_CHANGES)} changes`);
  }
  checkVolume(changes);
  return db.tx(async (tx) => {
    const done: number[] = [];
    // Recorded once at the end, however many changes a chapter gets.
    const touched: number[] = [];
    for (const { ref, status, attrs } of changes) {
      try {
        if (attrs === undefined && status === undefined) throw new HiveError("invalid", "set needs attrs or status");
        if (status !== undefined && !("chapter" in ref)) {
          throw new HiveError("invalid", "status needs a chapter or pages");
        }
        const changed = status === undefined ? undefined : await changeStatus(tx, actor, ref, status);
        touched.push(...(changed?.chapters ?? []));
        if (attrs !== undefined) await setAttrs(tx, actor, ref, attrs);
        done.push(changed?.pages ?? namedPages(ref));
      } catch (error) {
        // Of many changes, the answer says which one was refused; none of them is kept.
        if (error instanceof HiveError && changes.length > 1) {
          throw new HiveError(error.code, `${formatRef(ref)}: ${error.message}`);
        }
        throw error;
      }
    }
    await recordTrend(tx, touched);
    return done;
  });
};
