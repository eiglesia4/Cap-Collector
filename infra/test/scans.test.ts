// Infra for scans (CAP-40): Bedrock grant on the configured model only, ai config as env, scans-analyse sizing,
// ai config validation, and the Bedrock cost alarm on the alerts topic (ADR-002, ADR-004, ADR-008 §7). Since CAP-138
// (ADR-015) extract-text is the second Bedrock caller: same model grant, no table, no S3.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ROUTES as CONTRACT_ROUTES } from '@capcollector/shared';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { afterAll, describe, expect, it } from 'vitest';

import {
  BEDROCK_DAILY_INVOCATIONS_ALARM,
  CollectorsApiStack,
  FUNCTION_MEMORY_MB,
  FUNCTION_TIMEOUT_SECONDS,
  REPO_ROOT,
} from '../lib/collectors-api-stack.js';
import { CollectorsDataStack, UNSET_PARAMETER_VALUE } from '../lib/collectors-data-stack.js';
import {
  foundationModelId,
  type InstallationConfig,
  isInferenceProfile,
  loadInstallationConfig,
} from '../lib/config.js';
import { AI_ENV, ROUTES, WIRING } from '../lib/routes.js';
import { FIXTURE_CONFIG_DIR } from './fixtures.js';

const deployment = { installation: 'test', stage: 'dev' };
const NO_BUNDLING = { 'aws:cdk:bundling-stacks': [] };
const PLAIN_MODEL = 'anthropic.claude-haiku-test-v1:0';
const PROFILE_MODEL = `eu.${PLAIN_MODEL}`;
/** The model committed for test/dev since CAP-73 (ADR-008 §7: tuning the model is a config change). */
const HAIKU_5_5_PROFILE = 'eu.anthropic.claude-haiku-5-5';

const configWith = (modelId: string): InstallationConfig => ({
  config_version: 'test',
  region: 'test-region-1',
  app_origins: [],
  ai: { modelId, dhashThreshold: 10 },
  ops: { budgetEur: 10, logRetentionDays: 30, backupRetentionDays: 35 },
  tags: { project: 'capcollector-test', owner: 'tester' },
});

// esbuild wants entries under the project root, so fixtures live in the git-ignored infra/cdk.out/ — in a directory
// of their own: api-stack.test.ts removes `test-fixtures/` in its afterAll while this file may still be running.
const FIXTURES = join(REPO_ROOT, 'infra', 'cdk.out', 'test-fixtures-scans');
afterAll(() => rmSync(FIXTURES, { recursive: true, force: true }));

/** An api/src tree with a file for every contract handler, so every route gets its own function and grants. */
function fullApiSrc(): string {
  mkdirSync(FIXTURES, { recursive: true });
  const src = mkdtempSync(join(FIXTURES, 'scans-src-'));
  mkdirSync(join(src, 'handlers'));
  for (const { handler } of CONTRACT_ROUTES) {
    writeFileSync(join(src, 'handlers', `${handler}.ts`), 'export const handler = () => 0;\n');
  }
  return src;
}

function synth(modelId: string = PLAIN_MODEL) {
  const app = new App({ context: NO_BUNDLING });
  const config = configWith(modelId);
  const env = { region: config.region };
  const data = new CollectorsDataStack(app, 'CollectorsData', { env, deployment, config });
  const api = new CollectorsApiStack(app, 'CollectorsApi', {
    env,
    deployment,
    config,
    table: data.table,
    imagesBucket: data.imagesBucket,
    apiSrcDir: fullApiSrc(),
  });
  return { data: Template.fromStack(data), api: Template.fromStack(api) };
}

type Statement = { Action: string | string[]; Resource: unknown };
/** Bedrock statements per role logical id (`<Function>ServiceRole…`). */
function bedrockStatements(api: Template): Map<string, Statement[]> {
  const out = new Map<string, Statement[]>();
  for (const policy of Object.values(api.findResources('AWS::IAM::Policy'))) {
    const props = policy.Properties as { Roles: { Ref: string }[]; PolicyDocument: { Statement: Statement[] } };
    const bedrock = props.PolicyDocument.Statement.filter((s) =>
      [s.Action].flat().some((a) => a.startsWith('bedrock:')),
    );
    if (bedrock.length > 0) out.set(props.Roles[0]?.Ref ?? '', bedrock);
  }
  return out;
}

/** The roles (as function names) that may call Bedrock; every one gets the same statements as scans-analyse. */
const BEDROCK_CALLERS = ['ExtractText', 'ScansAnalyse'];
function bedrockRoles(statements: Map<string, Statement[]>): string[] {
  return [...statements.keys()].map((role) => role.replace(/ServiceRole.*$/, '')).sort();
}
function scansAnalyseStatement(statements: Map<string, Statement[]>): Statement | undefined {
  const entry = [...statements.entries()].find(([role]) => role.startsWith('ScansAnalyseServiceRole'));
  // Every Bedrock caller is scoped exactly like scans-analyse.
  for (const s of statements.values()) expect(s).toEqual(entry?.[1]);
  return entry?.[1][0];
}

/** Lambda functions keyed by logical id prefix (`ScansAnalyse`, `CapsGet`…). */
function functions(api: Template): Map<string, { MemorySize: number; Timeout: number; env: Record<string, unknown> }> {
  const out = new Map<string, { MemorySize: number; Timeout: number; env: Record<string, unknown> }>();
  for (const [id, fn] of Object.entries(api.findResources('AWS::Lambda::Function'))) {
    const p = fn.Properties as {
      MemorySize: number;
      Timeout: number;
      Environment?: { Variables?: Record<string, unknown> };
    };
    out.set(id.replace(/[0-9A-F]{8}$/, ''), {
      MemorySize: p.MemorySize,
      Timeout: p.Timeout,
      env: p.Environment?.Variables ?? {},
    });
  }
  return out;
}

describe('scans infra (CAP-40)', () => {
  it('[T-infra-028] only scans-analyse and extract-text may call Bedrock, and only InvokeModel on the configured model', () => {
    // Plain model id: the foundation model in the stack's region, nothing else.
    const plain = bedrockStatements(synth(PLAIN_MODEL).api);
    expect(bedrockRoles(plain)).toEqual(BEDROCK_CALLERS);
    const plainStatement = scansAnalyseStatement(plain);
    expect(plainStatement?.Action).toBe('bedrock:InvokeModel');
    const plainArn = JSON.stringify(plainStatement?.Resource);
    expect(plainArn).toContain(`:bedrock:test-region-1::foundation-model/${PLAIN_MODEL}`);
    expect(plainArn).not.toContain('inference-profile');

    // Inference profile id: the profile in this account/region plus the routed foundation model in any region.
    const profile = bedrockStatements(synth(PROFILE_MODEL).api);
    expect(bedrockRoles(profile)).toEqual(BEDROCK_CALLERS);
    const profileStatement = scansAnalyseStatement(profile);
    expect(profileStatement?.Action).toBe('bedrock:InvokeModel');
    const resources = JSON.stringify(profileStatement?.Resource);
    expect(resources).toContain(`:bedrock:test-region-1:`);
    expect(resources).toContain(`:inference-profile/${PROFILE_MODEL}`);
    expect(resources).toContain(`:bedrock:*::foundation-model/${PLAIN_MODEL}`);
    // Never a literal account: the profile ARN uses the AWS::AccountId pseudo parameter.
    expect(resources).toContain('AWS::AccountId');

    expect(isInferenceProfile(PROFILE_MODEL)).toBe(true);
    expect(isInferenceProfile(PLAIN_MODEL)).toBe(false);
    expect(foundationModelId(PROFILE_MODEL)).toBe(PLAIN_MODEL);
  });

  it('[T-infra-029] scans-analyse gets the ai config as env and 1024 MB / 20 s; other functions keep the defaults (extract-text: T-infra-061)', () => {
    const fns = functions(synth().api);
    const scans = fns.get('ScansAnalyse');
    expect(scans).toMatchObject({ MemorySize: 1024, Timeout: 20 });
    expect(scans?.env).toMatchObject({
      [AI_ENV.bedrockModelId]: PLAIN_MODEL,
      [AI_ENV.dhashThreshold]: '10',
    });
    // scans-analyse also reads the photos (images-get) and the stored hashes (table).
    expect(scans?.env).toHaveProperty('CAP_IMAGES_BUCKET');

    for (const [name, fn] of fns) {
      if (name === 'ScansAnalyse' || name === 'ExtractText') continue;
      expect(fn, name).toMatchObject({ MemorySize: FUNCTION_MEMORY_MB, Timeout: FUNCTION_TIMEOUT_SECONDS });
      expect(Object.keys(fn.env), name).not.toContain(AI_ENV.bedrockModelId);
      expect(Object.keys(fn.env), name).not.toContain(AI_ENV.dhashThreshold);
    }
  });

  it('[T-infra-030] config: ai is required, modelId a bare model or profile id (never an ARN), threshold 0..64', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-ai-'));
    const load = (ai?: unknown) => {
      writeFileSync(
        join(dir, 'test.dev.json'),
        JSON.stringify({
          config_version: 'v',
          region: 'r',
          ops: { budgetEur: 1, logRetentionDays: 1, backupRetentionDays: 1 },
          tags: { project: 'capcollector-test', owner: 'tester' },
          ...(ai !== undefined && { ai }),
        }),
      );
      return loadInstallationConfig(deployment, dir);
    };
    expect(load({ modelId: PROFILE_MODEL, dhashThreshold: 10 }).ai).toEqual({
      modelId: PROFILE_MODEL,
      dhashThreshold: 10,
    });
    expect(load({ modelId: PLAIN_MODEL, dhashThreshold: 0 }).ai.dhashThreshold).toBe(0);
    expect(load({ modelId: PLAIN_MODEL, dhashThreshold: 64 }).ai.dhashThreshold).toBe(64);

    expect(() => load()).toThrow(/"ai" is required/);
    expect(() => load('haiku')).toThrow(/"ai" is required/);
    for (const modelId of [
      undefined,
      '',
      'haiku',
      'arn:aws:bedrock:eu-west-1::foundation-model/anthropic.claude-haiku-test-v1:0',
      'Anthropic.Claude',
    ]) {
      expect(() => load({ modelId, dhashThreshold: 10 }), String(modelId)).toThrow(/"ai\.modelId" must be/);
    }
    for (const dhashThreshold of [undefined, -1, 65, 2.5, '10']) {
      expect(() => load({ modelId: PLAIN_MODEL, dhashThreshold }), String(dhashThreshold)).toThrow(
        /"ai\.dhashThreshold" must be an integer from 0 to 64/,
      );
    }

    // The committed test.dev target: the EU inference profile of Claude Haiku 5.5 (CAP-73), threshold 10 (ADR-004).
    const committed = loadInstallationConfig(deployment, FIXTURE_CONFIG_DIR).ai;
    expect(committed.dhashThreshold).toBe(10);
    expect(committed.modelId).toBe(HAIKU_5_5_PROFILE);
  });

  it('[T-infra-046] Claude Haiku 5.5 profile: grant on the EU profile + the foundation model in any region; alarm on the profile id', () => {
    // CAP-73: the committed test.dev model id, run through the same grant and alarm as any other configured model.
    expect(isInferenceProfile(HAIKU_5_5_PROFILE)).toBe(true);
    expect(foundationModelId(HAIKU_5_5_PROFILE)).toBe('anthropic.claude-haiku-5-5');

    const { api } = synth(HAIKU_5_5_PROFILE);
    const statements = bedrockStatements(api);
    expect(bedrockRoles(statements)).toEqual(BEDROCK_CALLERS);
    const statement = scansAnalyseStatement(statements);
    expect(statement?.Action).toBe('bedrock:InvokeModel');
    const resources = JSON.stringify(statement?.Resource);
    expect(resources).toContain(':bedrock:test-region-1:');
    expect(resources).toContain(':inference-profile/eu.anthropic.claude-haiku-5-5"');
    expect(resources).toContain(':bedrock:*::foundation-model/anthropic.claude-haiku-5-5"');
    // Nothing left of the previous model.
    expect(resources).not.toContain('haiku-4-5');

    api.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'cap-test-dev-bedrock-invocations',
      Dimensions: [{ Name: 'ModelId', Value: HAIKU_5_5_PROFILE }],
    });
    expect(functions(api).get('ScansAnalyse')?.env).toMatchObject({ [AI_ENV.bedrockModelId]: HAIKU_5_5_PROFILE });
    expect(functions(api).get('ExtractText')?.env).toMatchObject({ [AI_ENV.bedrockModelId]: HAIKU_5_5_PROFILE });
  });

  it('[T-infra-061] extract-text: authorizer, Bedrock like scans-analyse, model id env, 256 MB / 20 s, 30-day logs, no table or S3', () => {
    // CAP-138 (ADR-015 §1–2): the pasted text goes to the same model, text only, and is never stored.
    expect(ROUTES.find((r) => r.handler === 'extract-text')).toMatchObject({
      method: 'POST',
      path: '/extract/text',
      auth: true,
      grants: ['bedrock'],
      config: ['bedrockModelId'],
    });
    expect(WIRING['extract-text']?.secrets).toBeUndefined();

    const { api } = synth(PROFILE_MODEL);
    // JWT authorizer (CUSTOM) on the route.
    const routes = Object.values(api.findResources('AWS::ApiGatewayV2::Route')).map(
      (r) => r.Properties as { RouteKey: string; AuthorizationType: string },
    );
    expect(routes.find((r) => r.RouteKey === 'POST /extract/text')?.AuthorizationType).toBe('CUSTOM');

    // Sizing and env: the model id but not the dHash threshold (it compares nothing).
    const fn = functions(api).get('ExtractText');
    expect(fn).toMatchObject({ MemorySize: FUNCTION_MEMORY_MB, Timeout: 20 });
    expect(FUNCTION_MEMORY_MB).toBe(256);
    expect(fn?.env).toMatchObject({ [AI_ENV.bedrockModelId]: PROFILE_MODEL });
    expect(Object.keys(fn?.env ?? {})).not.toContain(AI_ENV.dhashThreshold);
    expect(Object.keys(fn?.env ?? {}).filter((k) => k.startsWith('CAP_') && k.endsWith('_SECRET'))).toEqual([]);

    // Logs kept 30 days, like every other function.
    const logGroups = Object.entries(api.findResources('AWS::Logs::LogGroup'));
    const logs = logGroups.find(([id]) => id.startsWith('ExtractTextLogs'))?.[1].Properties as {
      RetentionInDays: number;
    };
    expect(logs.RetentionInDays).toBe(30);

    // IAM: only bedrock:InvokeModel (plus the basic log permissions from the managed role); no DynamoDB, no S3.
    const own = Object.values(api.findResources('AWS::IAM::Policy'))
      .map((p) => p.Properties as { Roles: { Ref: string }[]; PolicyDocument: { Statement: Statement[] } })
      .filter((p) => p.Roles.some((r) => r.Ref.startsWith('ExtractTextServiceRole')));
    const actions = own.flatMap((p) => p.PolicyDocument.Statement.flatMap((s) => [s.Action].flat()));
    expect(actions).toEqual(['bedrock:InvokeModel']);
  });

  it('[T-infra-031] cost guard: daily Bedrock invocations alarm → alerts topic; e-mail subscribed only when set', () => {
    const { data, api } = synth();

    api.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'cap-test-dev-alerts' });
    const topicId = Object.keys(api.findResources('AWS::SNS::Topic'))[0];
    api.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'cap-test-dev-bedrock-invocations',
      Namespace: 'AWS/Bedrock',
      MetricName: 'Invocations',
      Dimensions: [{ Name: 'ModelId', Value: PLAIN_MODEL }],
      Statistic: 'Sum',
      Period: 86400,
      EvaluationPeriods: 1,
      Threshold: BEDROCK_DAILY_INVOCATIONS_ALARM,
      ComparisonOperator: 'GreaterThanThreshold',
      TreatMissingData: 'notBreaching',
      AlarmActions: [{ Ref: topicId }],
    });
    expect(BEDROCK_DAILY_INVOCATIONS_ALARM).toBe(300);

    // The e-mail lives in SSM (bootstrapped `unset`, CAP-60; no stack creates it) and is resolved at deploy time; the
    // subscription exists only under the condition "value ≠ unset" — without an e-mail, topic and alarm but no
    // subscription.
    data.resourceCountIs('AWS::SSM::Parameter', 0);
    const params = api.toJSON().Parameters as Record<string, { Default?: string }>;
    const emailParam = Object.keys(params).find((k) => params[k]?.Default === '/cap/test/dev/alert-email');
    expect(emailParam).toBeDefined();
    api.hasCondition('HasAlertEmail', {
      'Fn::Not': [{ 'Fn::Equals': [{ Ref: emailParam }, UNSET_PARAMETER_VALUE] }],
    });
    const subs = api.findResources('AWS::SNS::Subscription');
    expect(Object.values(subs)).toHaveLength(1);
    expect(Object.values(subs)[0]).toMatchObject({
      Condition: 'HasAlertEmail',
      Properties: { Protocol: 'email', Endpoint: { Ref: emailParam }, TopicArn: { Ref: topicId } },
    });

    // No function receives the e-mail.
    for (const [name, fn] of functions(api)) {
      expect(JSON.stringify(fn.env), name).not.toContain(String(emailParam));
    }
  });
});
