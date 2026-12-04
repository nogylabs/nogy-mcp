import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { registerCatalogueOpsTools } from './catalogue-ops-tools.js';

// NG-787-P3 — product version tools against a mocked nogira-core REST surface.

const CORE_URL = 'http://core.test';
const PRODUCT_ID = 'ce0c1329-2f70-49c7-887b-488580e2c9ea'; // NoGira Platform
const VERSION_ID = '0f7d2b1e-6a55-4c1d-9d7b-2a8e4f1c9b30';

type Handler = (args: any) => Promise<any>;
type Captured = { url: string; method: string; body: unknown };

function fakeServer() {
  const handlers = new Map<string, (args: any, extra: any) => Promise<any>>();
  const server = {
    registerTool(name: string, _config: unknown, handler: (args: any, extra: any) => Promise<any>) {
      handlers.set(name, handler);
    },
  };
  return { server: server as any, handlers };
}

function toolHandler(name: string): Handler {
  const { server, handlers } = fakeServer();
  registerCatalogueOpsTools(server, { coreUrl: CORE_URL }, () => ({ authHeader: 'Bearer test-token' }));
  const handler = handlers.get(name);
  assert.ok(handler, `tool ${name} is not registered`);
  return async (args) => {
    const result = await handler!(args, {});
    return JSON.parse(result.content[0].text);
  };
}

let originalFetch: typeof fetch;
let captured: Captured[];
let nextResponse: { status: number; body: unknown };

beforeEach(() => {
  originalFetch = globalThis.fetch;
  captured = [];
  nextResponse = { status: 200, body: { items: [] } };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    captured.push({ url, method, body: rawBody ? JSON.parse(rawBody) : undefined });
    return new Response(JSON.stringify(nextResponse.body), {
      status: nextResponse.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('listProductVersions', () => {
  it('defaults to status=all so existing names are visible', async () => {
    nextResponse = { status: 200, body: { items: [{ id: VERSION_ID, name: 'v1.2.0', status: 'PLANNED' }] } };
    const list = toolHandler('listProductVersions');
    const out = (await list({ productId: PRODUCT_ID })) as any;

    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, 'GET');
    assert.equal(captured[0].url, `${CORE_URL}/api/catalogue/products/${PRODUCT_ID}/versions?status=all`);
    assert.equal(out.items[0].name, 'v1.2.0');
  });

  it('passes an explicit status filter through', async () => {
    const list = toolHandler('listProductVersions');
    await list({ productId: PRODUCT_ID, status: 'RELEASED' });
    assert.equal(captured[0].url, `${CORE_URL}/api/catalogue/products/${PRODUCT_ID}/versions?status=RELEASED`);
  });

  it('surfaces 404 when the product does not exist', async () => {
    nextResponse = { status: 404, body: { error: 'Product not found' } };
    const list = toolHandler('listProductVersions');
    await assert.rejects(list({ productId: PRODUCT_ID }), /core 404/);
  });
});

describe('createProductVersion', () => {
  it('posts a PLANNED version and returns the created row', async () => {
    nextResponse = {
      status: 201,
      body: { id: VERSION_ID, name: 'v1.2.0', status: 'PLANNED', productEntityId: PRODUCT_ID },
    };
    const create = toolHandler('createProductVersion');
    const out = (await create({ productId: PRODUCT_ID, name: 'v1.2.0', status: 'PLANNED' })) as any;

    assert.equal(captured[0].method, 'POST');
    assert.equal(captured[0].url, `${CORE_URL}/api/catalogue/products/${PRODUCT_ID}/versions`);
    assert.deepEqual(captured[0].body, { name: 'v1.2.0', status: 'PLANNED' });
    assert.equal(out.id, VERSION_ID);
  });

  it('does not send productId in the body', async () => {
    const create = toolHandler('createProductVersion');
    await create({ productId: PRODUCT_ID, name: 'v1.2.1' });
    assert.equal('productId' in (captured[0].body as object), false);
  });

  it('surfaces a duplicate name as 409 so the caller can reuse the existing version', async () => {
    nextResponse = { status: 409, body: { error: 'Version name already exists for this product' } };
    const create = toolHandler('createProductVersion');
    await assert.rejects(create({ productId: PRODUCT_ID, name: 'v1.2.0' }), /core 409.*already exists/);
  });

  it('surfaces 403 for a denied write', async () => {
    nextResponse = { status: 403, body: { error: 'Forbidden' } };
    const create = toolHandler('createProductVersion');
    await assert.rejects(create({ productId: PRODUCT_ID, name: 'v9.9.9' }), /core 403/);
  });
});

describe('updateProductVersion', () => {
  it('transitions PLANNED to RELEASED with actualReleaseDate', async () => {
    nextResponse = {
      status: 200,
      body: { id: VERSION_ID, name: 'v1.2.0', status: 'RELEASED', actualReleaseDate: '2026-12-10T00:00:00.000Z' },
    };
    const update = toolHandler('updateProductVersion');
    const out = (await update(
      {
        productId: PRODUCT_ID,
        versionId: VERSION_ID,
        status: 'RELEASED',
        actualReleaseDate: '2026-12-10T00:00:00.000Z',
      },
    )) as any;

    assert.equal(captured[0].method, 'PATCH');
    assert.equal(captured[0].url, `${CORE_URL}/api/catalogue/products/${PRODUCT_ID}/versions/${VERSION_ID}`);
    assert.deepEqual(captured[0].body, {
      status: 'RELEASED',
      actualReleaseDate: '2026-12-10T00:00:00.000Z',
    });
    assert.equal(out.status, 'RELEASED');
  });

  it('sends null to clear a date', async () => {
    const update = toolHandler('updateProductVersion');
    await update({ productId: PRODUCT_ID, versionId: VERSION_ID, plannedReleaseDate: null });
    assert.deepEqual(captured[0].body, { plannedReleaseDate: null });
  });

  it('surfaces 404 when the version does not belong to the product', async () => {
    nextResponse = { status: 404, body: { error: 'Not found' } };
    const update = toolHandler('updateProductVersion');
    await assert.rejects(
      update({ productId: PRODUCT_ID, versionId: VERSION_ID, status: 'RELEASED' }),
      /core 404/,
    );
  });

  it('surfaces 409 on a duplicate rename', async () => {
    nextResponse = { status: 409, body: { error: 'Version name already exists for this product' } };
    const update = toolHandler('updateProductVersion');
    await assert.rejects(
      update({ productId: PRODUCT_ID, versionId: VERSION_ID, name: 'v1.2.0' }),
      /core 409/,
    );
  });
});
