// Contract tests for @capcollector/shared (CAP-12): fixtures round-trip, exchange v1 upload matrix, location codes,
// DynamoDB keys against data-model.md, and the OpenAPI document. IDs T-shared-001…005 (method.md § Tests).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import {
  Album,
  AppleSignInRequest,
  GoogleSignInRequest,
  CapPatch,
  CONTRACTS_VERSION,
  DEFAULT_LANGUAGE,
  EXCHANGE_INSTRUCTIONS,
  exchangeInstructions,
  SheetView,
  Healthz,
  Problem,
  ROUTES,
  RefreshRequest,
  SK_PREFIX,
  Session,
  UploadRequest,
  refreshSk,
  routeByHandler,
  toColonPath,
  AnalyseRequest,
  AnalyseResponse,
  SimilarCap,
  isUnknownBrand,
  EXTRACT_TEXT_MAX,
  ExtractTextRequest,
  ExtractTextResponse,
  extractTextInstructions,
  repairMojibake,
  formatCatalogNo,
  parseCatalogQuery,
  pocketPosition,
  catalogCounterSk,
  Source,
  Cap,
  CapHistory,
  CapInput,
  EXCHANGE_FIELD_SCHEMA,
  ExchangeDocumentV1,
  Location,
  Scan,
  brandGsi2,
  capSk,
  cellToPocket,
  emptyExchangeResponse,
  MULTI_IMPORT_LIMITS,
  MULTI_IMPORT_TEMPLATE,
  multiImportInstructions,
  exchangeSk,
  exchangeTtl,
  formatLocationCode,
  historySk,
  locationGsi1,
  lockSk,
  normaliseBrand,
  normaliseResponseFields,
  parseExchangeUpload,
  parseLocationCode,
  pocketToCell,
  scanSk,
  userPk,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));

describe('shared contracts', () => {
  it('[T-shared-001] every entity schema round-trips its fixture and rejects a broken one', () => {
    const cap = Cap.parse(fixture('cap.json'));
    expect(Cap.parse(cap)).toEqual(cap);
    expect(cap.location).toEqual({ kind: 'album', album: 'A', sheet: 3, pocket: 17 });

    // forTrade > quantity and self-variant are contract violations (cap.ts refinements)
    expect(Cap.safeParse({ ...cap, forTrade: 4 }).success).toBe(false);
    expect(Cap.safeParse({ ...cap, variantOf: cap.capId }).success).toBe(false);

    // CapInput is strict: an unknown key is rejected, defaults fill quantity/tags/source
    const input = CapInput.parse({ brand: 'Alhambra', images: cap.images });
    expect(input).toMatchObject({ brand: 'Alhambra', quantity: 1, forTrade: 0, tags: [], source: 'manual' });
    expect(CapInput.safeParse({ brand: 'x', images: cap.images, bogus: 1 }).success).toBe(false);

    const hist = CapHistory.parse({
      capId: cap.capId,
      ts: cap.updatedAt,
      source: 'manual',
      action: 'updated',
      changes: [{ field: 'year', from: null, to: 2023 }],
    });
    expect(hist.changes).toHaveLength(1);

    const scan = Scan.parse({
      scanId: cap.capId,
      ts: cap.createdAt,
      dhash: cap.dhash,
      outcome: 'duplicate',
      threshold: 10,
      aiCalled: false,
      match: { capId: cap.capId, hammingDistance: 3, by: 'dhash' },
    });
    expect(scan.aiCalled).toBe(false);
    expect(AnalyseRequest.parse({ scanId: cap.capId, dhash: cap.dhash, imageKeys: { top: 'k' } }).useAi).toBe(true);
    expect(AnalyseResponse.parse({ scanId: cap.capId, outcome: 'unidentified' }).suggestions).toEqual([]);

    const album = Album.parse({
      albumId: cap.capId,
      letter: 'A',
      name: 'GRANDE',
      kind: 'album',
      sheets: 10,
      cols: 6,
      rows: 7,
      pocketMm: 36,
      pitchMm: 40,
      createdAt: cap.createdAt,
      updatedAt: cap.updatedAt,
    });
    expect(album.cols).toBe(6);
    expect(Album.safeParse({ ...album, sheets: undefined }).success).toBe(false); // album kind needs geometry
    expect(Album.safeParse({ ...album, pitchMm: 30 }).success).toBe(false); // pitch < pocket
  });

  it('[T-shared-002] exchange v1: full document, bare response and batch are accepted; unknown format/version rejected; fields normalised', () => {
    const doc = ExchangeDocumentV1.parse(fixture('exchange-request.json'));
    expect(doc.schema).toEqual(EXCHANGE_FIELD_SCHEMA);
    expect(doc.response).toEqual(emptyExchangeResponse());

    expect(parseExchangeUpload(doc).kind).toBe('document');
    expect(parseExchangeUpload([doc, doc]).kind).toBe('batch');
    const bare = parseExchangeUpload(fixture('exchange-response-bare.json'));
    expect(bare.kind).toBe('response');

    expect(() => parseExchangeUpload({ ...doc, format: 'other.format' })).toThrow(/unknown exchange format/);
    expect(() => parseExchangeUpload({ ...doc, version: 2 })).toThrow(/unsupported exchange version/);

    if (bare.kind !== 'response') throw new Error('unreachable');
    const n = normaliseResponseFields(bare.response.fields);
    expect(n.fields).toEqual({
      brand: 'Asahi',
      variant: 'Super Dry',
      producer: 'Asahi Breweries',
      country: 'JP',
      type: 'beer',
      material: 'aluminium',
      closure: 'pry-off',
      year: 2019,
      description: 'Silver cap with black Asahi wordmark',
      textOnCap: 'ASAHI SUPER DRY',
    });
    expect(n.ignored).toEqual(['price']);
    expect(n.problems).toEqual([]);

    const bad = normaliseResponseFields({ brand: 'X', country: 'Atlantis', year: 'unknown', type: 'kombucha' });
    expect(bad.fields).toEqual({ brand: 'X' });
    expect(bad.problems).toEqual(expect.arrayContaining(['country: Atlantis', 'year: unknown', 'type: kombucha']));
  });

  it('[T-shared-003] location codes: format A·3·17, parse lenient separators, row-major cell maths', () => {
    const loc = Location.parse({ kind: 'album', album: 'A', sheet: 3, pocket: 17 });
    expect(formatLocationCode(loc)).toBe('A·3·17');
    expect(formatLocationCode({ kind: 'box', album: 'B' })).toBe('B');

    for (const text of ['A·3·17', 'a-3-17', 'A.3.17', 'A 3 17', ' A/3/17 '])
      expect(parseLocationCode(text)).toEqual(loc);
    expect(parseLocationCode('B')).toEqual({ kind: 'box', album: 'B' });
    expect(parseLocationCode('B', 'frame')).toEqual({ kind: 'frame', album: 'B' });
    for (const text of ['', 'AB·3·17', 'A·0·1', 'A·3', 'Mahou']) expect(parseLocationCode(text)).toBeNull();

    expect(Location.safeParse({ kind: 'album', album: 'A' }).success).toBe(false); // album needs sheet+pocket
    expect(Location.safeParse({ kind: 'box', album: 'a' }).success).toBe(false); // lower-case letter

    expect(pocketToCell(17, 6)).toEqual({ row: 3, col: 5 });
    expect(cellToPocket(3, 5, 6)).toBe(17);
    expect(pocketToCell(42, 6)).toEqual({ row: 7, col: 6 });
  });

  it('[T-shared-004] DynamoDB keys follow data-model.md (PK/SK per entity, GSI1 location, GSI2 brand, TTL)', () => {
    expect(userPk('u1')).toBe('USER#u1');
    expect(capSk('01A')).toBe('CAP#01A');
    expect(historySk('2026-10-31T10:00:00.000Z')).toBe('HIST#2026-10-31T10:00:00.000Z');
    expect(scanSk('2026-10-31T10:00:00.000Z', 'S1')).toBe('SCAN#2026-10-31T10:00:00.000Z#S1');
    expect(exchangeSk('R1')).toBe('EXCHANGE#R1');
    expect(lockSk('ALB1', { kind: 'album', album: 'A', sheet: 3, pocket: 7 })).toBe('LOCK#ALB1#3#7');

    expect(locationGsi1('ALB1', { kind: 'album', album: 'A', sheet: 3, pocket: 7 })).toEqual({
      gsi1pk: 'LOC#ALB1#3',
      gsi1sk: 'POCKET#07',
    });

    expect(normaliseBrand('Estrella Galicia 1906')).toBe('estrellagalicia1906');
    expect(normaliseBrand('Mahou Clásica')).toBe(normaliseBrand('MAHOU clasica'));
    expect(brandGsi2('Mahou', 'Clásica', 'C1')).toEqual({ gsi2pk: 'BRAND#mahou', gsi2sk: 'VAR#clasica#CAP#C1' });
    expect(brandGsi2('Mahou', undefined, 'C1').gsi2sk).toBe('VAR#_#CAP#C1');

    expect(exchangeTtl(Date.UTC(2026, 9, 31)) - Math.floor(Date.UTC(2026, 9, 31) / 1000)).toBe(30 * 86400);
  });

  it('[T-shared-005] openapi.yaml parses, declares every v0.1 route and references only schemas it defines', () => {
    const api = parseYaml(readFileSync(join(here, '..', '..', 'doc', 'spec', 'openapi.yaml'), 'utf8')) as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };
    expect(api.openapi).toBe('3.1.0');
    expect(Object.keys(api.paths)).toHaveLength(ROUTES.length ? new Set(ROUTES.map((r) => r.path)).size : 0);
    const expected = [
      '/healthz',
      '/auth/apple',
      '/auth/google',
      '/auth/refresh',
      '/uploads',
      '/caps',
      '/caps/{capId}',
      '/caps/{capId}/history',
      '/caps/{capId}/location',
      '/scans/analyse',
      '/scans',
      '/extract/text',
      '/albums',
      '/albums/{albumId}',
      '/albums/{albumId}/sheets/{sheet}',
      '/albums/{albumId}/next-free',
      '/exchange/requests',
      '/exchange/requests/{requestId}',
    ];
    expect(Object.keys(api.paths).sort()).toEqual(expected.sort());

    const text = JSON.stringify(api);
    const refs = [...text.matchAll(/#\/components\/schemas\/([A-Za-z]+)/g)].map((m) => m[1]!);
    const defined = new Set(Object.keys(api.components.schemas));
    for (const r of new Set(refs)) expect(defined, `schema ${r} referenced but not defined`).toContain(r);
  });
});

describe('shared contracts v0.2 (CAP-26)', () => {
  const api = () =>
    parseYaml(readFileSync(join(here, '..', '..', 'doc', 'spec', 'openapi.yaml'), 'utf8')) as {
      info: { version: string };
      paths: Record<string, Record<string, { security?: unknown[] }>>;
    };

  it('[T-shared-006] routes manifest equals openapi.yaml: same path+method set, auth matches security markers, handler names unique', () => {
    const doc = api();
    expect(doc.info.version).toBe(CONTRACTS_VERSION);
    const fromApi = new Set<string>();
    const publicOps = new Set<string>();
    for (const [path, ops] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        if (method === 'parameters') continue;
        const key = `${method.toUpperCase()} ${path}`;
        fromApi.add(key);
        if (Array.isArray(op.security) && op.security.length === 0) publicOps.add(key);
      }
    }
    const fromRoutes = new Set(ROUTES.map((r) => `${r.method} ${r.path}`));
    expect([...fromRoutes].sort()).toEqual([...fromApi].sort());
    for (const r of ROUTES) expect(r.auth, `${r.method} ${r.path} auth`).toBe(!publicOps.has(`${r.method} ${r.path}`));
    expect(
      ROUTES.filter((r) => !r.auth)
        .map((r) => r.handler)
        .sort(),
    ).toEqual(['auth-apple', 'auth-google', 'auth-refresh', 'healthz']);
    expect(new Set(ROUTES.map((r) => r.handler)).size).toBe(ROUTES.length);
    expect(routeByHandler('caps-get')?.path).toBe('/caps/{capId}');
    expect(toColonPath('/albums/{albumId}/sheets/{sheet}')).toBe('/albums/:albumId/sheets/:sheet');
  });

  it('[T-shared-007] http schemas, CapPatch semantics (no defaults, null clears), refresh key, server-filled albumId', () => {
    expect(
      Problem.parse({ title: 'Unprocessable', status: 422, errors: [{ path: 'brand', message: 'required' }] }).status,
    ).toBe(422);
    expect(Problem.safeParse({ title: 'x' }).success).toBe(false);
    expect(Healthz.parse({ status: 'ok' })).toEqual({ status: 'ok' });
    expect(Session.safeParse({ accessToken: 'a', refreshToken: 'r', expiresAt: '2026-11-02T10:00:00Z' }).success).toBe(
      true,
    );
    expect(RefreshRequest.safeParse({ refreshToken: 'r', extra: 1 }).success).toBe(false); // strict
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(AppleSignInRequest.parse({ identityToken: 't', codeVerifier: verifier }).authorizationCode).toBeUndefined();
    expect(AppleSignInRequest.safeParse({ identityToken: 't', codeVerifier: 'short' }).success).toBe(false);
    expect(UploadRequest.safeParse({ side: 'top', contentType: 'image/webp', bytes: 1_048_577 }).success).toBe(false);
    expect(UploadRequest.safeParse({ side: 'top', contentType: 'image/webp', bytes: 10, capId: 'x' }).success).toBe(
      false,
    ); // capId dropped in v0.2

    // CapPatch: only the keys sent come back; null clears; forTrade/quantity have no defaults any more
    expect(CapPatch.parse({ year: 2022 })).toEqual({ year: 2022 });
    expect(CapPatch.parse({ producer: null, variantOf: null })).toEqual({ producer: null, variantOf: null });
    expect(CapPatch.safeParse({ brand: null }).success).toBe(false); // brand is required on the record: not clearable
    expect(CapPatch.safeParse({ location: { kind: 'box', album: 'B' } }).success).toBe(false); // own route
    expect(CapPatch.safeParse({ images: null }).success).toBe(false);

    expect(refreshSk('abc')).toBe('REFRESH#abc');
    expect(SK_PREFIX.refresh).toBe('REFRESH#');

    const loc = Location.parse({
      kind: 'album',
      album: 'A',
      sheet: 1,
      pocket: 2,
      albumId: '01JBF6Z3Q8K2M4N6P8R0S2T4V6',
    });
    expect(loc.albumId).toBe('01JBF6Z3Q8K2M4N6P8R0S2T4V6');
    expect(formatLocationCode(loc)).toBe('A·1·2'); // albumId never leaks into the human code
    expect(
      Cap.safeParse({ ...(fixture('cap.json') as object), imageUrls: { top: 'https://s3.example/x' } }).success,
    ).toBe(true);
  });
});

describe('shared contracts v0.3 (CAP-76)', () => {
  it('[T-shared-008] v0.3 additions: optional SheetPocket.thumbUrl (URL), no new routes', () => {
    expect(routeByHandler('albums-get')).toBeUndefined();
    const base = {
      albumId: '01JBF70A1B2C3D4E5F6G7H8J9K',
      letter: 'A',
      sheet: 1,
      cols: 6,
      rows: 7,
      pockets: [{ pocket: 1, capId: '01JBF70A1B2C3D4E5F6G7H8J9K', brand: 'Mahou', thumbKey: 'u1/x/top.webp' }],
    };
    expect(SheetView.safeParse(base).success).toBe(true); // v0.2 responses stay valid
    const withUrl = { ...base, pockets: [{ ...base.pockets[0], thumbUrl: 'https://s3.example/x?sig=1' }] };
    expect(SheetView.safeParse(withUrl).success).toBe(true);
    const bad = { ...base, pockets: [{ ...base.pockets[0], thumbUrl: 'not a url' }] };
    expect(SheetView.safeParse(bad).success).toBe(false);
  });
});

describe('shared contracts v0.4 (CAP-95)', () => {
  it('[T-shared-009] v0.4: optional AnalyseRequest.language (es|en), Spanish default, language-aware AI instructions, version 0.4.0', () => {
    expect(DEFAULT_LANGUAGE).toBe('es');
    const base = {
      scanId: '01JBF70A1B2C3D4E5F6G7H8J9K',
      dhash: '0123456789abcdef',
      imageKeys: { top: 'u1/x/top.webp' },
    };
    expect(AnalyseRequest.safeParse(base).success).toBe(true); // v0.3 requests stay valid
    expect(AnalyseRequest.safeParse({ ...base, language: 'es' }).success).toBe(true);
    expect(AnalyseRequest.safeParse({ ...base, language: 'fr' }).success).toBe(false);
    expect(exchangeInstructions('es')).toContain('Write `description` in Spanish');
    expect(exchangeInstructions('en')).toContain('Write `description` in English');
    expect(EXCHANGE_INSTRUCTIONS).toBe(exchangeInstructions('en'));
    for (const text of [exchangeInstructions('es'), EXCHANGE_INSTRUCTIONS]) {
      expect(text).toContain('a brewery → beer');
      expect(text).toContain('`year`');
      expect(text).not.toMatch(/use null when unsure/i);
    }
  });
});

describe('shared contracts v0.5 (CAP-107)', () => {
  it('[T-shared-010] v0.5: POST /auth/google (public) with GoogleSignInRequest { idToken, codeVerifier }, version 0.5.0', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(GoogleSignInRequest.safeParse({ idToken: 't', codeVerifier: verifier }).success).toBe(true);
    expect(GoogleSignInRequest.safeParse({ idToken: 't', codeVerifier: 'short' }).success).toBe(false);
    expect(GoogleSignInRequest.safeParse({ idToken: '', codeVerifier: verifier }).success).toBe(false);
    expect(GoogleSignInRequest.safeParse({ idToken: 't', codeVerifier: verifier, extra: 1 }).success).toBe(false);
    expect(ROUTES.find((r) => r.path === '/auth/google')).toMatchObject({
      method: 'POST',
      handler: 'auth-google',
      auth: false,
    });
  });
});

/** `a ≥ b` for `x.y.z` versions (a string compare breaks at 0.10). */
const atLeast = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x?.[i] ?? 0) !== (y?.[i] ?? 0)) return (x?.[i] ?? 0) > (y?.[i] ?? 0);
  return true;
};

describe('shared contracts v0.6 (CAP-119)', () => {
  it('[T-shared-011] v0.6: multi-import prompt (2 mm margin, file naming, one zip, shared field rules), empty template, limits, version 0.6.0', () => {
    expect(atLeast(CONTRACTS_VERSION, '0.6.0')).toBe(true);
    for (const language of ['es', 'en'] as const) {
      const text = multiImportInstructions(language);
      expect(text).toContain('about 2 mm');
      expect(text).toContain('`<brand>_<variant>`');
      expect(text).toContain('`Unknown`');
      expect(text).toContain('ONE zip');
      expect(text).toContain(`at most ${MULTI_IMPORT_LIMITS.maxCaps} caps`);
      // The field rules are the single-cap ones, so both prompts stay in step.
      expect(text).toContain('a brewery → beer');
      expect(exchangeInstructions(language)).toContain('a brewery → beer');
    }
    expect(multiImportInstructions('es')).toContain('Write `description` in Spanish.');
    expect(exchangeInstructions('en')).toContain('Return ONLY the JSON of `response`.');
    // The template is empty: no requestId, no known, every value null, and the upload parser accepts it.
    expect(MULTI_IMPORT_TEMPLATE).toEqual(emptyExchangeResponse());
    expect(Object.keys(MULTI_IMPORT_TEMPLATE)).not.toContain('known');
    expect(parseExchangeUpload(MULTI_IMPORT_TEMPLATE).kind).toBe('response');
    expect(MULTI_IMPORT_LIMITS).toEqual({ maxCaps: 50, maxZipBytes: 50 * 1024 * 1024 });
  });
});

describe('shared contracts v0.8 (CAP-131)', () => {
  it('[T-shared-012] v0.8: AnalyseResponse.similar — SimilarCap by brand|dhash, at most 3, optional (ADR-014)', () => {
    expect(atLeast(CONTRACTS_VERSION, '0.8.0')).toBe(true);
    const scanId = '01KAAAAAAAAAAAAAAAAAAAAAAA';
    const capId = '01KBBBBBBBBBBBBBBBBBBBBBBB';
    expect(AnalyseResponse.parse({ scanId, outcome: 'identified' }).similar).toBeUndefined();
    const one = { capId, by: 'brand', hammingDistance: 23 } as const;
    expect(AnalyseResponse.parse({ scanId, outcome: 'identified', similar: [one] }).similar).toEqual([
      { ...one, matchingFields: 0 },
    ]);
    expect(SimilarCap.safeParse({ ...one, matchingFields: 7 }).success).toBe(false);
    expect(SimilarCap.safeParse({ ...one, by: 'variant' }).success).toBe(false);
    expect(SimilarCap.safeParse({ ...one, hammingDistance: 65 }).success).toBe(false);
    expect(AnalyseResponse.safeParse({ scanId, outcome: 'identified', similar: [one, one, one, one] }).success).toBe(
      false,
    );
  });
});

describe('shared contracts v0.8 — unknown brands (CAP-131)', () => {
  it('[T-shared-013] isUnknownBrand: empty and placeholders ("Unknown", "Desconocida", "N/A", "?") never count as a brand (ADR-014 §7)', () => {
    for (const b of [
      undefined,
      null,
      '',
      '  ',
      'Unknown',
      'UNKNOWN',
      'desconocida',
      'Desconocido',
      'N/A',
      '?',
      'none',
      'Sin marca',
    ])
      expect(isUnknownBrand(b)).toBe(true);
    for (const b of ['Daura', 'Bliss', 'Mahou', 'Unknown Mortal Orchestra']) expect(isUnknownBrand(b)).toBe(false);
  });
});

describe('shared contracts v0.9 (CAP-136)', () => {
  it('[T-shared-014] v0.9: POST /extract/text route, ExtractText request/response, prompt, repairMojibake (ADR-015)', () => {
    expect(atLeast(CONTRACTS_VERSION, '0.9.0')).toBe(true);
    expect(
      ROUTES.some((r) => r.method === 'POST' && r.path === '/extract/text' && r.handler === 'extract-text' && r.auth),
    ).toBe(true);
    expect(ExtractTextRequest.safeParse({ text: 'Marca: Del Río', language: 'es' }).success).toBe(true);
    expect(ExtractTextRequest.safeParse({ text: '   ' }).success).toBe(false);
    expect(ExtractTextRequest.safeParse({ text: 'x'.repeat(EXTRACT_TEXT_MAX + 1) }).success).toBe(false);
    expect(ExtractTextRequest.safeParse({ text: 'a', extra: 1 }).success).toBe(false);
    const r = ExtractTextResponse.parse({ fields: { brand: 'Cerveza Del Río', country: 'ES' }, aiModel: 'm' });
    expect(r.confidence).toEqual({});
    expect(extractTextInstructions('es')).toContain('in Spanish');
    expect(extractTextInstructions('en')).toContain('never translate them');
    // ADR-015 §3: the owner's Gemini text.
    expect(repairMojibake('Cerveza Del RÃ­o, EspaÃ±a')).toBe('Cerveza Del Río, España');
    expect(repairMojibake('Cerveza Del Río')).toBe('Cerveza Del Río');
    expect(repairMojibake('Ã and a ☃')).toBe('Ã and a ☃');
    // Per run (CAP-137 review): an intact "·" next to broken text doesn't block the repair.
    expect(repairMojibake('Marca: Cerveza Del RÃ­o · Elaborador: Cervezas Arriaca (EspaÃ±a)')).toBe(
      'Marca: Cerveza Del Río · Elaborador: Cervezas Arriaca (España)',
    );
    expect(repairMojibake('â€œPelliconiâ€\u009d')).toBe('“Pelliconi”');
  });
});

describe('shared contracts v0.10 (CAP-147)', () => {
  it('[T-shared-015] v0.10: catalogue number (server-owned, Nº 0042, search parsing), source system, counter key, pocket row/column (ADR-016)', () => {
    expect(CONTRACTS_VERSION).toBe('0.10.0');
    expect(atLeast('0.10.0', '0.9.0')).toBe(true);
    // §1: optional on Cap, never in a PATCH.
    const raw = fixture('cap.json') as Record<string, unknown>;
    const { catalogNo: _drop, ...withoutNo } = raw;
    expect(Cap.parse(withoutNo).catalogNo).toBeUndefined();
    expect(Cap.parse({ ...raw, catalogNo: 42 }).catalogNo).toBe(42);
    expect(Cap.safeParse({ ...raw, catalogNo: 0 }).success).toBe(false);
    expect(CapPatch.safeParse({ catalogNo: 7 }).success).toBe(false);
    expect(formatCatalogNo(42)).toBe('0042');
    expect(formatCatalogNo(12345)).toBe('12345');
    // §3: search text read as a number.
    for (const q of ['42', '0042', '#42', 'Nº 42', 'nº42', 'No. 42', 'n°42', ' 42 '])
      expect(parseCatalogQuery(q)).toBe(42);
    for (const q of ['A·3·17', 'Mahou 5', '0', '', 'abc', '12345678']) expect(parseCatalogQuery(q)).toBeNull();
    // §4: the backfill's provenance.
    expect(Source.safeParse('system').success).toBe(true);
    // §2: counter item key.
    expect(catalogCounterSk).toBe('COUNTER#catalog');
    expect(catalogCounterSk.startsWith(SK_PREFIX.counter)).toBe(true);
    // §5: row-major, 1-based.
    expect(pocketPosition(17, 6)).toEqual({ row: 3, col: 5 });
    expect(pocketPosition(1, 6)).toEqual({ row: 1, col: 1 });
    expect(pocketPosition(42, 6)).toEqual({ row: 7, col: 6 });
    expect(() => pocketPosition(0, 6)).toThrow();
  });
});
