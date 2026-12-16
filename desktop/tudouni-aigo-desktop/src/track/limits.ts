/**
 * The Track limits, mirrored from the runtime.
 *
 * Authority: `internal/track/limits.go` (docs/design/track-contract.md section 2).
 * The desktop only *shows* these (the budget bar, the "too many files" hint) and
 * never enforces them: the runtime decides what is injected. They are mirrored
 * rather than fetched because `ui(track)` carries the budget limit but not the
 * file ceilings, and a ceiling the person can see before hitting it is the point.
 *
 * `tests/track-limits.test.ts` reads the Go file and fails when the two drift.
 */

/** Most files under `context/` that are injected. */
export const MAX_CONTEXT_FILES = 64;
/** Largest single `context/` file, in bytes (256 KiB). */
export const MAX_CONTEXT_FILE_BYTES = 262_144;
/** Largest `context/` total, in bytes (512 KiB). */
export const MAX_CONTEXT_BYTES = 524_288;
/** Most files a Track listing returns per section. */
export const MAX_LISTED_FILES = 200;
/** The injection budget, in estimated tokens. */
export const INJECTION_TOKEN_BUDGET = 16_000;

/** Go constant name -> the value mirrored here. The test walks this table. */
export const TRACK_LIMIT_MIRROR: Readonly<Record<string, number>> = {
  MaxContextFiles: MAX_CONTEXT_FILES,
  MaxContextFileBytes: MAX_CONTEXT_FILE_BYTES,
  MaxContextBytes: MAX_CONTEXT_BYTES,
  MaxListedFiles: MAX_LISTED_FILES,
  InjectionTokenBudget: INJECTION_TOKEN_BUDGET,
};
