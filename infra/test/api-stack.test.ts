// CollectorsApi stack (CAP-15): routes from shared + wiring (CAP-27), handler stubs, authorizer, IAM, CORS, settings.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { ROUTES as CONTRACT_ROUTES, type RouteDef } from '@capcollector/shared';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../lib/app.js';
import {
  CollectorsApiStack,
  FUNCTION_MEMORY_MB,
  FUNCTION_TIMEOUT_SECONDS,
  missingHandlers,
  REPO_ROOT,
  THROTTLE,
} from '../lib/collectors-api-stack.js';
import { CollectorsDataStack, settingParameterName } from '../lib/collectors-data-stack.js';
import type { Deployment, InstallationConfig } from '../lib/config.js';
import { AUTHORIZER_SECRETS, type Route, ROUTES, SECRET_ENV, WIRING, wireRoutes } from '../lib/routes.js';
import { handler as denyAll } from '../lib/stubs/authorizer-deny.js';
import { handler as notImplemented } from '../lib/stubs/not-implemented.js';
import { FIXTURE_CONFIG_DIR } from './fixtures.js';

const ENV_KEYS = ['CDK_DEFAULT_ACCOUNT', 'CAP_ACCOUNT_TEST_DEV', 'CAP_INSTALLATION', 'CAP_STAGE'];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const deployment: Deployment = { installation: 'test', stage: 'dev' };
const config: InstallationConfig = {
  config_version: 'test',
  region: 'test-region-1',
  app_origins: ['capacitor://localhost', 'http://localhost:5173'],
  ai: { modelId: 'anthropic.claude-test-v1:0', dhashThreshold: 10 },
  ops: { budgetEur: 10, logRetentionDays: 30, backupRetentionDays: 35 },
  tags: { project: 'capcollector-test', owner: 'tester' },
};
/** Unit tests never run esbuild: the stack is checked, not the bundles (CI `npm run synth` bundles for real). */
const NO_BUNDLING = { 'aws:cdk:bundling-stacks': [] };

// esbuild wants entries under the project root, so fixtures live in the git-ignored infra/cdk.out/.
const FIXTURES = join(REPO_ROOT, 'infra', 'cdk.out', 'test-fixtures');
afterAll(() => rmSync(FIXTURES, { recursive: true, force: true }));

/** An api/src tree in a temp dir with only the given handler files (and optionally the real authorizer). */
type S3Statement = { Action: string | string[]; Resource: unknown };

function fakeApiSrc(handlers: readonly string[], withAuthorizer = false): string {
  mkdirSync(FIXTURES, { recursive: true });
  const src = mkdtempSync(join(FIXTURES, 'api-src-'));
  mkdirSync(join(src, 'handlers'));
  for (const h of handlers) writeFileSync(join(src, 'handlers', `${h}.ts`), 'export const handler = () => 0;\n');
  if (withAuthorizer) {
    mkdirSync(join(src, 'auth'));
    writeFileSync(join(src, 'auth', 'authorizer.ts'), 'export const handler = () => 0;\n');
  }
  return src;
}

function apiStack(opts: { apiSrcDir?: string; routes?: readonly Route[]; context?: Record<string, unknown> } = {}) {
  const app = new App({ context: { ...NO_BUNDLING, ...opts.context } });
  const data = new CollectorsDataStack(app, 'CollectorsData', { deployment, config });
  const api = new CollectorsApiStack(app, 'CollectorsApi', {
    deployment,
    config,
    table: data.table,
    imagesBucket: data.imagesBucket,
    ...(opts.apiSrcDir !== undefined && { apiSrcDir: opts.apiSrcDir }),
    ...(opts.routes !== undefined && { routes: opts.routes }),
  });
  return { data, api, template: Template.fromStack(api) };
}

type Resources = Record<string, { Type: string; Properties: Record<string, unknown> }>;
const stripHash = (logicalId: string) => logicalId.replace(/[0-9A-F]{8}$/, '');

/** A readable, hash-free view of the stack: route → function + auth, function sizing/env, IAM actions per function. */
function summarise(template: Template) {
  const res = template.toJSON().Resources as Resources;
  const ofType = (t: string) => Object.entries(res).filter(([, r]) => r.Type === t);
  const integrationTarget = new Map(
    ofType('AWS::ApiGatewayV2::Integration').map(([id, r]) => {
      const uri = r.Properties.IntegrationUri as { 'Fn::GetAtt': [string, string] };
      return [id, stripHash(uri['Fn::GetAtt'][0])];
    }),
  );
  const routes = Object.fromEntries(
    ofType('AWS::ApiGatewayV2::Route')
      .map(([, r]) => {
        const target = r.Properties.Target as { 'Fn::Join': [string, [string, { Ref: string }]] };
        const integration = target['Fn::Join'][1][1].Ref;
        return [
          r.Properties.RouteKey as string,
          `${integrationTarget.get(integration)} ${String(r.Properties.AuthorizationType)}`,
        ];
      })
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
  const functions = Object.fromEntries(
    ofType('AWS::Lambda::Function')
      .filter(([, r]) => r.Properties.Runtime === 'nodejs24.x')
      .map(([id, r]) => {
        const p = r.Properties as {
          MemorySize: number;
          Timeout: number;
          Architectures: string[];
          LoggingConfig: { LogFormat: string };
          Environment: { Variables: Record<string, unknown> };
        };
        return [
          stripHash(id),
          {
            memory: p.MemorySize,
            timeout: p.Timeout,
            arch: p.Architectures.join(','),
            logs: p.LoggingConfig.LogFormat,
            env: Object.keys(p.Environment.Variables).sort(),
          },
        ];
      }),
  );
  const policies = Object.fromEntries(
    ofType('AWS::IAM::Policy').map(([, r]) => {
      const roles = r.Properties.Roles as { Ref: string }[];
      const doc = r.Properties.PolicyDocument as { Statement: { Action: string | string[] }[] };
      const actions = doc.Statement.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action])).sort();
      return [stripHash(roles[0]?.Ref ?? ''), actions];
    }),
  );
  return { routes, functions, policies };
}

describe('CollectorsApi stack', () => {
  it('[T-infra-016] infra routes are the shared ROUTES plus wiring: every contract handler wired, no stray wiring', () => {
    // Paths, methods and auth come from @capcollector/shared unchanged; the comparison with openapi.yaml lives only in
    // T-shared-006 (CAP-27 retired the copy that was here).
    const strip = ({ method, path, handler, auth }: RouteDef) => ({ method, path, handler, auth });
    expect(ROUTES.map(strip)).toEqual(CONTRACT_ROUTES.map(strip));

    // Every contract handler has an explicit WIRING entry, and WIRING names nothing else.
    expect(Object.keys(WIRING).sort()).toEqual(CONTRACT_ROUTES.map((r) => r.handler).sort());

    // Public routes get no table/S3 grant beyond what the auth flow needs; wiring is copied, not invented.
    for (const route of ROUTES) expect(route.grants).toEqual(WIRING[route.handler]?.grants);
    expect(ROUTES.find((r) => r.handler === 'healthz')).toMatchObject({ auth: false, grants: [] });

    // CAP-48: every landed handler that opens the repositories (DynamoDB) has the table; without it the deployed
    // Lambda fails with AccessDenied. Covers the exchange-requests handlers (CAP-44).
    const handlersDir = join(REPO_ROOT, 'api', 'src', 'handlers');
    const usesTable = readdirSync(handlersDir)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => readFileSync(join(handlersDir, f), 'utf8').includes('getRepositories'))
      .map((f) => f.replace(/\.ts$/, ''));
    expect(usesTable).toEqual(
      expect.arrayContaining(['exchange-requests-list', 'exchange-requests-create', 'exchange-requests-patch']),
    );
    for (const handler of usesTable) expect(WIRING[handler]?.grants, handler).toContain('table');

    // A route the contract adds before infra wires it deploys with nothing granted (and the check above fails).
    const added: RouteDef = { method: 'GET', path: '/new', handler: 'new-thing', auth: true };
    expect(wireRoutes([added], {})).toEqual([{ ...added, grants: [] }]);
    expect(wireRoutes([added], { 'new-thing': { grants: ['table'], secrets: ['sessionSecret'] } })).toEqual([
      { ...added, grants: ['table'], secrets: ['sessionSecret'] },
    ]);
  });

  it('[T-infra-059] auth-google is public, granted like auth-apple; the Google settings reach only auth-google and auth-refresh', () => {
    // CAP-109 (ADR-011 §1–2): same grants and session secret as auth-apple, no authorizer, nothing else.
    expect(ROUTES.find((r) => r.handler === 'auth-google')).toMatchObject({
      method: 'POST',
      path: '/auth/google',
      auth: false,
    });
    expect(WIRING['auth-google']?.grants).toEqual(WIRING['auth-apple']?.grants);
    expect(WIRING['auth-google']?.secrets).toEqual([
      'googleClientIds',
      'googleIdentities',
      'accountEmails',
      'sessionSecret',
    ]);
    // Refresh accepts the uids Google subs map to (architect note on CAP-109), so it reads the map, not the client ids.
    expect(WIRING['auth-refresh']?.secrets).toEqual([
      'allowedAppleSubs',
      'googleIdentities',
      'accountEmails',
      'sessionSecret',
    ]);
    for (const [handler, wiring] of Object.entries(WIRING)) {
      if (handler === 'auth-google' || handler === 'auth-refresh') continue;
      expect(wiring.secrets ?? [], handler).not.toContain('googleClientIds');
      expect(wiring.secrets ?? [], handler).not.toContain('googleIdentities');
    }

    // Synthesised: the route has no authorizer, the env holds exactly the wired settings, IAM equals auth-apple's.
    const { template } = apiStack({ apiSrcDir: fakeApiSrc(['auth-apple', 'auth-google', 'auth-refresh'], true) });
    const s = summarise(template);
    expect(s.routes['POST /auth/google']).toBe('AuthGoogle NONE');
    expect(s.functions.AuthGoogle?.env).toEqual(
      expect.arrayContaining(['CAP_GOOGLE_CLIENT_IDS', 'CAP_GOOGLE_IDENTITIES', 'CAP_SESSION_SECRET']),
    );
    expect(s.functions.AuthGoogle?.env).not.toContain(SECRET_ENV.allowedAppleSubs);
    expect(s.functions.AuthGoogle?.env).not.toContain(SECRET_ENV.appleClientIds);
    expect(s.functions.AuthRefresh?.env).toContain('CAP_GOOGLE_IDENTITIES');
    expect(s.functions.AuthRefresh?.env).not.toContain('CAP_GOOGLE_CLIENT_IDS');
    for (const [fn, { env }] of Object.entries(s.functions)) {
      if (fn === 'AuthGoogle' || fn === 'AuthRefresh') continue;
      expect(env, fn).not.toContain('CAP_GOOGLE_CLIENT_IDS');
      expect(env, fn).not.toContain('CAP_GOOGLE_IDENTITIES');
    }
    expect(s.policies.AuthGoogleServiceRole).toEqual(s.policies.AuthAppleServiceRole);
  });

  it('[T-infra-060] account-emails reaches auth-apple, auth-google and auth-refresh only, from its SSM parameter', () => {
    // CAP-127 (ADR-013 §1, §4): sign-in by verified e-mail on both providers; refresh accepts the mapped uids.
    const AUTH = ['auth-apple', 'auth-google', 'auth-refresh'];
    expect(SECRET_ENV.accountEmails).toBe('CAP_ACCOUNT_EMAILS');
    for (const [handler, wiring] of Object.entries(WIRING)) {
      if (AUTH.includes(handler)) expect(wiring.secrets, handler).toContain('accountEmails');
      else expect(wiring.secrets ?? [], handler).not.toContain('accountEmails');
    }
    expect(AUTHORIZER_SECRETS).not.toContain('accountEmails');

    // Synthesised with every contract handler present: only the three auth functions carry the variable, and its
    // value is the `/cap/test/dev/account-emails` template parameter (a Ref), never a literal.
    const { template } = apiStack({ apiSrcDir: fakeApiSrc([...new Set(ROUTES.map((r) => r.handler))], true) });
    const s = summarise(template);
    const carrying = Object.entries(s.functions)
      .filter(([, f]) => f.env.includes('CAP_ACCOUNT_EMAILS'))
      .map(([fn]) => fn)
      .sort();
    expect(carrying).toEqual(['AuthApple', 'AuthGoogle', 'AuthRefresh']);
    const json = template.toJSON() as {
      Parameters: Record<string, { Default?: string }>;
      Resources: Record<string, { Type: string; Properties: Record<string, unknown> }>;
    };
    const param = Object.entries(json.Parameters).find(([, p]) => p.Default === '/cap/test/dev/account-emails');
    expect(param).toBeDefined();
    for (const r of Object.values(json.Resources).filter((x) => x.Type === 'AWS::Lambda::Function')) {
      const env = (r.Properties.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables;
      if (env?.CAP_ACCOUNT_EMAILS !== undefined) expect(env.CAP_ACCOUNT_EMAILS).toEqual({ Ref: param?.[0] });
    }
  });

  it('[T-infra-027] every handler that returns a Cap can presign image GETs: images-get on list/get/create/patch/location-put', () => {
    // CAP-35: a Cap in a response carries presigned `imageUrls`; without s3:GetObject S3 refuses those URLs.
    // CAP-59: caps-location-put returns `{ cap, swapped? }` (CAP-50).
    // CAP-77: albums-sheet presigns `SheetPocket.thumbUrl` (contracts v0.3), so it is listed before the api lands it.
    const CAP_RETURNING = ['caps-list', 'caps-get', 'caps-create', 'caps-patch', 'caps-location-put', 'albums-sheet'];
    // Kept complete from the API sources: every handler that calls withImageUrls is in the list.
    const handlersDir = join(REPO_ROOT, 'api', 'src', 'handlers');
    const presigning = readdirSync(handlersDir)
      .filter((f) => f.endsWith('.ts') && readFileSync(join(handlersDir, f), 'utf8').includes('withImageUrls('))
      .map((f) => f.slice(0, -'.ts'.length));
    expect(presigning.length).toBeGreaterThan(0);
    expect(CAP_RETURNING).toEqual(expect.arrayContaining(presigning));
    for (const handler of CAP_RETURNING) {
      expect(WIRING[handler]?.grants, handler).toEqual(expect.arrayContaining(['table', 'images-get']));
    }
    // Synthesised: each of those functions has an s3:GetObject statement on the images bucket objects.
    const { template } = apiStack({ apiSrcDir: fakeApiSrc(CAP_RETURNING) });
    const policies = Object.values(template.findResources('AWS::IAM::Policy')).map((p) => JSON.stringify(p));
    for (const handler of CAP_RETURNING) {
      const fn = handler.replace(/(^|-)([a-z])/g, (_m, _d: string, c: string) => c.toUpperCase());
      const own = policies.filter((p) => p.includes(`"${fn}ServiceRole`));
      expect(
        own.some((p) => p.includes('"s3:GetObject"')),
        handler,
      ).toBe(true);
    }
  });

  it('[T-infra-047] albums-sheet presigns pocket thumbnails: s3:GetObject on the images bucket objects, never PutObject', () => {
    // CAP-77 (contracts v0.3, CAP-76): `SheetPocket.thumbUrl` is a presigned GET; same pattern as CAP-59.
    expect(WIRING['albums-sheet']?.grants).toEqual(['table', 'images-get']);
    const { template } = apiStack({ apiSrcDir: fakeApiSrc(['albums-sheet']) });
    const own = Object.values(template.findResources('AWS::IAM::Policy'))
      .map((p) => JSON.stringify(p))
      .filter((p) => p.includes('"AlbumsSheetServiceRole'));
    expect(own).toHaveLength(1);
    const statements = (JSON.parse(own[0] ?? '{}') as { Properties: { PolicyDocument: { Statement: S3Statement[] } } })
      .Properties.PolicyDocument.Statement;
    const s3 = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3:')));
    expect(s3).toHaveLength(1);
    expect(s3[0]?.Action).toBe('s3:GetObject');
    // The images bucket objects (`<bucket arn>/*`), nothing else.
    expect(JSON.stringify(s3[0]?.Resource)).toMatch(/GetAttImages\w*Arn\w*"},"\/\*"/);
    expect(JSON.stringify(statements)).not.toContain('s3:PutObject');
    expect(JSON.stringify(statements)).not.toContain('bedrock:');
  });

  it('[T-infra-017] a manifest handler without a file is served by the 501 stub, or fails synth in strict mode', () => {
    const routes: Route[] = [
      { method: 'GET', path: '/healthz', handler: 'healthz', auth: false, grants: [] },
      { method: 'GET', path: '/caps', handler: 'caps-list', auth: true, grants: ['table'] },
      { method: 'POST', path: '/caps', handler: 'caps-create', auth: true, grants: ['table'] },
    ];
    const src = fakeApiSrc(['healthz', 'orphan-handler']);
    expect(missingHandlers(routes, src)).toEqual(['caps-list', 'caps-create']);

    // Strict mode (context requireAllHandlers=true): a clear synth error naming every missing file.
    expect(() => apiStack({ apiSrcDir: src, routes, context: { requireAllHandlers: 'true' } })).toThrow(
      /handlers without a file in api\/src\/handlers\/: caps-list, caps-create/,
    );

    // Default: both missing routes share ONE stub function; the stub gets no IAM grants; orphans are warned about.
    const { api, template } = apiStack({ apiSrcDir: src, routes });
    const s = summarise(template);
    expect(s.routes).toEqual({
      'GET /caps': 'NotImplemented CUSTOM',
      'GET /healthz': 'Healthz NONE',
      'POST /caps': 'NotImplemented CUSTOM',
    });
    expect([...api.functions.keys()].sort()).toEqual(['authorizer', 'healthz', 'not-implemented']);
    expect(Object.keys(s.policies)).not.toContain('NotImplementedServiceRole');
    Annotations.fromStack(api).hasWarning('*', Match.stringLikeRegexp('orphan-handler.ts has no route'));

    // The real authorizer replaces the deny-all stub as soon as api/src/auth/authorizer.ts exists.
    expect(api.authorizerEntry).toMatch(/infra\/lib\/stubs\/authorizer-deny\.ts$/);
    const withAuth = apiStack({ apiSrcDir: fakeApiSrc(['healthz'], true), routes: routes.slice(0, 1) });
    expect(withAuth.api.authorizerEntry).toMatch(/auth\/authorizer\.ts$/);

    // In the repo today: only healthz exists, so every other route is the stub — and strict mode would say so.
    const real = missingHandlers(ROUTES, join(REPO_ROOT, 'api', 'src'));
    expect(real).not.toContain('healthz');
    expect(real.length + 1).toBeLessThanOrEqual(ROUTES.length);
  });

  it('[T-infra-018] snapshot: functions sized and logged as specified, authorizer on every protected route, IAM scoped', () => {
    // A fixture with one handler per kind of grant, so the IAM shape is visible before dev-api merges them.
    const src = fakeApiSrc(['healthz', 'auth-apple', 'caps-get', 'caps-patch', 'uploads-create']);
    const { data, api, template } = apiStack({ apiSrcDir: src });
    const s = summarise(template);
    expect(s).toMatchSnapshot();

    // Every auth: true route carries the Lambda authorizer; public routes none.
    for (const route of ROUTES) {
      const key = `${route.method} ${route.path}`;
      expect(s.routes[key]?.endsWith(route.auth ? ' CUSTOM' : ' NONE')).toBe(true);
    }
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'REQUEST',
      EnableSimpleResponses: true,
      IdentitySource: ['$request.header.Authorization'],
      AuthorizerResultTtlInSeconds: 300,
    });
    for (const fn of Object.values(s.functions)) {
      expect(fn).toMatchObject({
        memory: FUNCTION_MEMORY_MB,
        timeout: FUNCTION_TIMEOUT_SECONDS,
        arch: 'arm64',
        logs: 'JSON',
      });
    }
    template.allResourcesProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });

    // IAM: healthz nothing; uploads only s3:PutObject; caps-get and caps-patch table + s3:GetObject (CAP-35), never Put.
    expect(s.policies).not.toHaveProperty('HealthzServiceRole');
    expect(s.policies.UploadsCreateServiceRole).toEqual(['s3:PutObject']);
    expect(s.policies.CapsGetServiceRole).toContain('s3:GetObject');
    expect(s.policies.CapsGetServiceRole).toContain('dynamodb:Query');
    expect(s.policies.CapsPatchServiceRole?.filter((a) => a.startsWith('s3:'))).toEqual(['s3:GetObject']);

    // Settings only where the manifest says so.
    const appleEnv = (WIRING['auth-apple']?.secrets ?? []).map((n) => SECRET_ENV[n]);
    expect(s.functions.AuthApple?.env).toEqual(expect.arrayContaining(appleEnv));
    expect(s.functions.AuthApple?.env).not.toContain(SECRET_ENV.googleClientIds);
    expect(s.functions.CapsGet?.env).not.toContain(SECRET_ENV.sessionSecret);
    expect(s.functions.Authorizer?.env).toContain(SECRET_ENV.sessionSecret);
    expect(s.functions.Authorizer?.env).not.toContain(SECRET_ENV.allowedAppleSubs);

    // CORS: any origin, no credentials (CAP-62); the API no longer imports WebUrl; throttling, outputs.
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      ProtocolType: 'HTTP',
      CorsConfiguration: Match.objectLike({ AllowOrigins: ['*'], AllowCredentials: false }),
    });
    expect(JSON.stringify(template.toJSON())).not.toContain('cap-test-dev-data-WebUrl');
    Template.fromStack(data).hasOutput('WebUrl', { Export: { Name: 'cap-test-dev-data-WebUrl' } });
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: { ThrottlingRateLimit: THROTTLE.rateLimit, ThrottlingBurstLimit: THROTTLE.burstLimit },
    });
    for (const key of ['ApiUrl', 'ApiId']) template.hasOutput(key, { Export: { Name: `cap-test-dev-api-${key}` } });
    // healthz, auth-apple, caps-get, caps-patch, uploads-create + authorizer + the 501 stub for everything else.
    expect(api.functions.size).toBe(7);
  });

  it('[T-infra-062] every Lambda in both stacks runs nodejs24.x: none on nodejs22.x or older (CAP-144)', () => {
    // Our functions (handlers, authorizer, stubs) and CDK's own custom-resource providers alike.
    const { data, template } = apiStack();
    const runtimes = [Template.fromStack(data), template].flatMap((t) =>
      Object.entries(t.findResources('AWS::Lambda::Function')).map(
        ([id, r]) => [id, (r.Properties as { Runtime?: string }).Runtime] as const,
      ),
    );
    expect(runtimes.length).toBeGreaterThan(ROUTES.length);
    for (const [id, runtime] of runtimes) {
      expect(runtime, id).toBe('nodejs24.x');
      const major = Number(/^nodejs(\d+)/.exec(runtime ?? '')?.[1] ?? 0);
      expect(major, id).toBeGreaterThanOrEqual(24);
    }
  });

  it('[T-infra-021] stubs: the placeholder answers 501 problem+json and the stub authorizer denies everything', async () => {
    const res = await notImplemented();
    expect(res.statusCode).toBe(501);
    expect(res.headers['content-type']).toBe('application/problem+json');
    expect(JSON.parse(res.body)).toMatchObject({ status: 501, title: 'Not Implemented' });
    expect(await denyAll()).toEqual({ isAuthorized: false });
  });

  it('[T-infra-022] settings: no stack creates the SSM parameters (CAP-60); the API reads them by name at deploy', () => {
    const { data, template } = apiStack({ apiSrcDir: fakeApiSrc(['healthz', 'auth-apple']) });
    Template.fromStack(data).resourceCountIs('AWS::SSM::Parameter', 0);
    template.resourceCountIs('AWS::SSM::Parameter', 0);
    expect(settingParameterName(deployment, 'allowedAppleSubs')).toBe('/cap/test/dev/allowed-apple-subs');

    // The API stack takes them as SSM-typed CloudFormation parameters (re-resolved on every deploy); `alertEmail`
    // (CAP-40) is read by the stack for the alerts subscription, never passed to a function.
    const params = template.toJSON().Parameters as Record<string, { Type: string; Default: string }>;
    const ssm = Object.values(params).filter(
      (p) => p.Type === 'AWS::SSM::Parameter::Value<String>' && p.Default.startsWith('/cap/'),
    );
    expect(ssm.map((p) => p.Default).sort()).toEqual(
      ['accountEmails', 'alertEmail', 'allowedAppleSubs', 'appleClientIds', 'sessionSecret']
        .map((n) => `/cap/test/dev/${n.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`)
        .sort(),
    );

    // The real app wires it the same way and deploys data first.
    const built = buildApp(
      new App({ context: { ...NO_BUNDLING, installation: 'test', stage: 'dev' } }),
      FIXTURE_CONFIG_DIR,
    );
    expect(built.api.dependencies).toContain(built.data);
  });
});
