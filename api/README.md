# CapCollector API

One Lambda handler per route (`src/handlers/`) behind an API Gateway HTTP API. The logic is in `src/lib/`, and
DynamoDB sits behind the repository interface in `src/lib/repo/`. The contracts are in `@capcollector/shared` and
`doc/spec/openapi.yaml`. To run the API locally, use `npm run api:local` from the repository root (see the root README).

## Configuration

Every Lambda reads its settings from environment variables, which are validated once per cold start
(`src/lib/config.ts`). `CAP_TABLE_NAME`, `CAP_IMAGES_BUCKET` and `CAP_STAGE` are required. Region and credentials come
from the standard AWS environment (the Lambda role when deployed, or your `AWS_PROFILE` / `AWS_REGION` locally).

## One-off: catalogue-number backfill (ADR-016 §4)

Since contracts v0.10, every new cap gets a catalogue number (`catalogNo`, shown as `Nº 0042`) from a per-user counter
when it is created. Caps created before that deploy have no number. `backfill:catalog` numbers them, once.

- **What it numbers:** every cap without a `catalogNo`, tombstoned ones included, per user. They are sorted by
  `createdAt` and then by `capId`, and numbered from the user's counter + 1. Caps created between the deploy and the
  run already hold the first numbers, so the old ones follow them.
- **What it writes:** for each cap, one transaction with the cap's `catalogNo` (only if it still has none), a `HIST#`
  entry (`action: updated`, `source: system`, change `catalogNo` → n) and the counter.
- **Running it again is safe:** a second run finds nothing to number and writes nothing.
- **Logs:** only cap ids, numbers and totals. Users appear by position (`user 1/1`), never by id.

Who runs it: Edu, with his own AWS credentials, after deploying the API that assigns numbers. Agents never run it.

```bash
# 1. Deploy first (CollectorsData + CollectorsApi with CAP-148), so new caps already get numbers.
npm run deploy

# 2. Point the script at the table, with the same variables the API uses. TableName is an output of the
#    CollectorsData stack; the bucket is only needed because the API config requires it.
export AWS_PROFILE=<profile> AWS_REGION=<region of infra/config/<inst>.<stage>.json>
export CAP_STAGE=<stage> CAP_TABLE_NAME=<TableName output> CAP_IMAGES_BUCKET=<ImagesBucketName output>

# 3. Dry run: lists `capId → n` in date order and the totals; writes nothing.
npm run build:shared
npm run backfill:catalog -w @capcollector/api -- --dry-run

# 4. The real run, then a second dry run that must say "would number 0 caps".
npm run backfill:catalog -w @capcollector/api
npm run backfill:catalog -w @capcollector/api -- --dry-run
```

The script needs `dynamodb:Scan`, `GetItem` and `TransactWriteItems` on the table. Anything other than `--dry-run` on
the command line is refused. If a transaction is refused (a cap or the counter changed during the run), the script
stops with a conflict: run it again, and it carries on from where it stopped.
