// `npm run backfill:catalog -w @capcollector/api -- [--dry-run]` (CAP-148, ADR-016 §4): numbers the caps created
// before v0.10. Table name from the API's own validated config (CAP_TABLE_NAME …, api/src/lib/config.ts); region and
// credentials from the caller's AWS environment (AWS_PROFILE / AWS_REGION), never from code. Run by Edu after the
// deploy, dry run first; the logic and its tests live in src/lib/backfill.ts.
import { backfillCatalog, parseBackfillArgs } from '../src/lib/backfill.js';
import { loadConfig } from '../src/lib/config.js';
import { createDocumentClient, createDynamoRepositories } from '../src/lib/repo/dynamo.js';

async function main(): Promise<void> {
  const { dryRun } = parseBackfillArgs(process.argv.slice(2));
  const config = loadConfig();
  const repos = createDynamoRepositories(createDocumentClient(config), config.tableName);
  console.log(`${dryRun ? 'DRY RUN — nothing is written. ' : ''}Table ${config.tableName}`);
  await backfillCatalog(repos, { dryRun, log: (line) => console.log(line) });
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
