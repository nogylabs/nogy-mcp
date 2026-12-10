import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNogiraMcpServer } from '../mcp/mcp-server.js';
import {
  buildPublicCatalog,
  categorizeTool,
  listRegisteredToolNames,
  operationForTool,
} from './build-public-catalog.js';

describe('public MCP catalog (NGDEV-362-P5)', () => {
  it('exposes the NG-787-P3 product version tools under catalog', () => {
    const { tools } = buildPublicCatalog();
    for (const name of ['listProductVersions', 'createProductVersion', 'updateProductVersion']) {
      const entry = tools.tools.find((t) => t.name === name);
      assert.ok(entry, `${name} missing from /tools.json`);
      assert.equal(entry.category, 'catalog');
    }
  });

  it('tool names match live registered tools exactly', () => {
    const server = createNogiraMcpServer();
    const registered = listRegisteredToolNames(server);
    const { tools } = buildPublicCatalog();
    const catalogNames = tools.tools.map((t) => t.name).sort();
    assert.deepEqual(catalogNames, registered);
    assert.equal(tools.toolCount, registered.length);
    assert.ok(tools.toolCount >= 30, `expected a full tool surface, got ${tools.toolCount}`);
  });

  it('each tool has schema + category + operation', () => {
    const { tools, mcp } = buildPublicCatalog();
    assert.equal(mcp.toolsCatalogPath, '/tools.json');
    assert.equal(mcp.authentication.type, 'bearer_pat');
    // tokenPrefix hint "ng_pat_" is public; reject embedded long token-like values
    assert.ok(!/"ng_pat_[A-Za-z0-9]{20,}"/.test(JSON.stringify({ mcp, tools })));
    assert.ok(!JSON.stringify(mcp).toLowerCase().includes('jwt_secret'));
    assert.ok(!JSON.stringify(mcp).includes('NOGY_CORE_URL'));
    assert.ok(!JSON.stringify(mcp).includes('NOGIRA_CORE_URL'));

    for (const t of tools.tools) {
      assert.ok(t.name);
      assert.equal(typeof t.description, 'string');
      assert.ok(t.inputSchema && typeof t.inputSchema === 'object');
      assert.ok(Array.isArray(t.required));
      assert.ok(Array.isArray(t.optional));
      assert.ok(['read', 'write'].includes(t.operation));
      assert.ok(
        ['workspaces', 'activities', 'wiki', 'search', 'catalog', 'links', 'other'].includes(t.category),
      );
    }
  });

  it('classifies known tools', () => {
    assert.equal(categorizeTool('searchActivities'), 'search');
    assert.equal(categorizeTool('getWikiPage'), 'wiki');
    assert.equal(categorizeTool('listWorkspaces'), 'workspaces');
    assert.equal(categorizeTool('linkActivityToWikiPage'), 'links');
    assert.equal(categorizeTool('listActivityAttachments'), 'activities');
    assert.equal(categorizeTool('uploadWikiAttachment'), 'wiki');
    assert.equal(categorizeTool('listProductVersions'), 'catalog');
    assert.equal(categorizeTool('createProductVersion'), 'catalog');
    assert.equal(categorizeTool('updateProductVersion'), 'catalog');
    assert.equal(operationForTool('getWikiPage', {}), 'read');
    assert.equal(operationForTool('updateWikiPage', {}), 'write');
    assert.equal(operationForTool('listProductVersions', {}), 'read');
    assert.equal(operationForTool('createProductVersion', {}), 'write');
    assert.equal(operationForTool('updateProductVersion', {}), 'write');
    assert.equal(operationForTool('renameWikiPage', {}), 'write');
    assert.equal(operationForTool('uploadActivityAttachment', {}), 'write');
    assert.equal(operationForTool('deleteActivityAttachment', {}), 'write');
  });
});
