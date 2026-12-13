// One-off catalogue-number backfill (CAP-148, ADR-016 §4; data-model.md § Invariants "Catalogue number"): numbers the
// caps created before v0.10, per user, in `createdAt` then `capId` order, starting after the user's counter. Each cap,
// its `HIST#` entry (`source: system`) and the counter go in one transaction; a second run finds nothing to do.
// The CLI wrapper is api/scripts/backfill-catalog.ts; Edu runs it, never an agent (no cloud in tests).
import { Cap, type CapHistory } from '@capcollector/shared';

import { albumIdOf } from './caps.js';
import type { Repositories } from './repo/types.js';
import { after } from './time.js';

export interface BackfillAssignment {
  capId: string;
  catalogNo: number;
}

export interface BackfillReport {
  dryRun: boolean;
  /** Users whose partition holds at least one cap. */
  users: number;
  /** Caps that already had a number (left alone). */
  alreadyNumbered: number;
  /** Numbers handed out (or, with `dryRun`, that would be). */
  assignments: BackfillAssignment[];
}

export interface BackfillOptions {
  dryRun: boolean;
  /** One line per assignment and per user; only ids and numbers, never personal data. */
  log?: (line: string) => void;
  clock?: () => number;
}

/** createdAt ascending, then capId (ADR-016 §4). */
const byCreation = (a: Cap, b: Cap) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.capId < b.capId ? -1 : a.capId > b.capId ? 1 : 0);

export async function backfillCatalog(repos: Repositories, opts: BackfillOptions): Promise<BackfillReport> {
  const log = opts.log ?? (() => {});
  const report: BackfillReport = { dryRun: opts.dryRun, users: 0, alreadyNumbered: 0, assignments: [] };
  const uids = await repos.caps.userIds();
  for (const [index, uid] of uids.entries()) {
    report.users++;
    const caps = await repos.caps.listAll(uid, { includeDeleted: true });
    const todo = caps.filter((c) => c.catalogNo === undefined).sort(byCreation);
    report.alreadyNumbered += caps.length - todo.length;
    let last = await repos.caps.catalogCounter(uid);
    // The uid is an identity-provider subject: the log names the user by position only.
    log(`user ${index + 1}/${uids.length}: ${todo.length} to number, counter at ${last}`);
    for (const prev of todo) {
      const catalogNo = last + 1;
      if (!opts.dryRun) {
        // A new instant (strictly after updatedAt) keeps the HIST# key unique and moves the optimistic-concurrency
        // token, so a PATCH that read the cap before this write cannot drop the number (ADR-006).
        const ts = after(prev.updatedAt, opts.clock);
        const cap = Cap.parse({ ...prev, catalogNo, updatedAt: ts });
        const history: CapHistory = {
          capId: prev.capId,
          ts,
          source: 'system',
          action: 'updated',
          changes: [{ field: 'catalogNo', to: catalogNo }],
        };
        const albumId = await albumIdOf(repos, uid, prev);
        await repos.caps.assignCatalogNo(
          uid,
          { cap: prev, ...(albumId ? { albumId } : {}) },
          { cap, ...(albumId ? { albumId } : {}), history },
          last,
        );
      }
      last = catalogNo;
      report.assignments.push({ capId: prev.capId, catalogNo });
      log(`${prev.capId} → ${catalogNo}`);
    }
  }
  log(
    `${opts.dryRun ? 'dry run: would number' : 'numbered'} ${report.assignments.length} caps ` +
      `(${report.alreadyNumbered} already numbered) across ${report.users} users`,
  );
  return report;
}

/** `--dry-run` is the only flag; anything else is refused so a typo never turns a dry run into a real one. */
export function parseBackfillArgs(argv: readonly string[]): { dryRun: boolean } {
  const unknown = argv.filter((a) => a !== '--dry-run');
  if (unknown.length > 0) throw new Error(`unknown argument(s): ${unknown.join(' ')} (only --dry-run is accepted)`);
  return { dryRun: argv.includes('--dry-run') };
}
