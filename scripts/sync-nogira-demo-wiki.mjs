#!/usr/bin/env node
/**
 * Sync nogira/README.md, docs/*.md, docs/releases/*.md → demo MCP wiki.
 * Ref: .cursor/rules/core/mcp-wiki-sync.mdc
 *
 * Usage (from nogira-mcp/):
 *   DEMO_MCP_PAT='<pat>' node scripts/sync-nogira-demo-wiki.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NOGIRA_ROOT = path.resolve(__dirname, '../../nogira');

const DEMO_MCP_URL = process.env.DEMO_MCP_URL || 'https://demo.mcp.nogira.io/mcp';
const DEMO_PAT = process.env.DEMO_MCP_PAT || process.env.NOGIRA_DEMO_MCP_PAT;
const WORKSPACE_ID = '1dad0b5e-4487-48f8-b36c-f77caeb573a8';
const README_PAGE_ID = '5ec1cc69-ef37-4960-a10e-c0f579460290';
const RELEASES_PARENT_ID = '35e0d64e-4937-4e41-a31a-2e025d3dfdf9';
const DOCS_PARENT_ID = '249fc056-4a50-4912-88b0-ae2b6e367ce1';

const DOC_FILES = [
  'wiki.md',
  'wiki-macros.md',
  'mcp.md',
  'deployment.md',
  'quick-start.md',
  'roadmap.md',
  'faq.md',
  'event-challenges.md',
];

const IMAGE_EXT_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

function escapeAttr(value) {
  return value.replace(/"/g, '&quot;').replace(/</g, '');
}

function buildWikiImageFigureMarkup(attachmentId, alt, width = 700, align = 'center') {
  const src = `/api/wiki/attachments/${attachmentId}/download?variant=preview`;
  const safeAlt = escapeAttr((alt || 'image').trim() || 'image');
  return [
    '',
    `<figure class="nogira-img-align-${align}">`,
    '  <img',
    `    src="${src}"`,
    `    width="${width}"`,
    `    alt="${safeAlt}"`,
    '  />',
    '</figure>',
    '',
  ].join('\n');
}

function mimeFromFile(filePath) {
  return IMAGE_EXT_MIME[path.extname(filePath).toLowerCase()] ?? null;
}

function resolveImagePath(markdownFile, src) {
  const clean = src.trim().split('?')[0];
  if (!clean || clean.startsWith('/api/wiki/attachments/') || /^https?:\/\//i.test(clean)) {
    return null;
  }
  const repoFile = markdownFile.startsWith('docs/') || markdownFile === 'README.md'
    ? markdownFile
    : path.join('docs', markdownFile);
  const baseDir = path.dirname(path.join(NOGIRA_ROOT, repoFile));
  return path.resolve(baseDir, clean);
}

function findReusableAttachment(items, fileName, sizeBytes) {
  return items.find((item) => item.fileName === fileName && item.sizeBytes === sizeBytes);
}

function read(filePath) {
  return fs.readFileSync(path.join(NOGIRA_ROOT, filePath), 'utf8');
}

function titleFromReleaseFile(name) {
  const ver = name.replace('.md', '');
  return `Release ${ver}`;
}

function titleFromDocFile(name) {
  return name.replace(/\.md$/, '');
}

function parseChangelogVersions() {
  const md = read('CHANGELOG.md');
  const rows = [];
  for (const line of md.split('\n')) {
    const m = line.match(/^\| \[([0-9.]+)\]\(docs\/releases\/([0-9.]+\.md)\) \| (.+) \|$/);
    if (m) rows.push({ version: m[1], summary: m[3] });
  }
  return rows;
}

function buildReleasesIndexBody(versionRows) {
  const lines = [
    '# Releases',
    '',
    'Shipped NoGira Community Edition versions. Each version has a child page with full release notes.',
    '',
    '## Version index',
    '',
    '| Version | Summary |',
    '|---------|---------|',
  ];
  for (const row of versionRows.slice(0, 12)) {
    lines.push(`| ${row.version} | ${row.summary} |`);
  }
  lines.push('', '## Shipped features (done)', '');
  lines.push('| NGF | Feature | Version | Status |');
  lines.push('|-----|---------|---------|--------|');
  const doneFeatures = [
    ['NGF-067', '**Wiki Navigation & Collaboration**<br><small>Wiki layout polish (0.2.1); navigation, macros, Change Parent, DnD (0.2.0).</small>', '0.2.0 / 0.2.1', 'done'],
    ['NGF-062', '**Relationships & Traceability Engine**<br><small>Activity↔wiki/whiteboard links, backlinks, impact.</small>', '0.1.19', 'done'],
    ['NGF-052', '**Workspace Whiteboards**<br><small>Realtime canvas, connectors, presence.</small>', '0.1.17', 'done'],
    ['NGF-051', '**User privacy & account lifecycle**<br><small>Self-delete, archive, onboarding controls.</small>', '0.1.15', 'done'],
    ['NGF-048', '**Event Challenge Engine**<br><small>Presenter/attendee challenge flows.</small>', '0.1.14', 'done'],
    ['NGF-026', '**NoGira MCP Integration Platform**<br><small>PAT auth, nogira-mcp tools.</small>', '0.1.13', 'done'],
    ['NGF-044', '**Archive elements in workspace**<br><small>Archive/restore/purge across entity types.</small>', '0.1.18', 'done'],
    ['NGF-043', '**Basic Wiki**<br><small>Markdown-first workspace wiki foundation.</small>', '0.1.5', 'done'],
  ];
  for (const row of doneFeatures) {
    lines.push(`| ${row[0]} | ${row[1]} | ${row[2]} | ${row[3]} |`);
  }
  lines.push('', '_Synced from `nogira/CHANGELOG.md` and `docs/releases/` — done features only._');
  return lines.join('\n');
}

async function main() {
  if (!DEMO_PAT) {
    console.error('Set DEMO_MCP_PAT or NOGIRA_DEMO_MCP_PAT');
    process.exit(1);
  }

  const transport = new StreamableHTTPClientTransport(new URL(DEMO_MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${DEMO_PAT}` } },
  });
  const client = new Client({ name: 'nogira-demo-wiki-sync', version: '1.0.0' });
  await client.connect(transport);

  const wikiIndex = new Map();
  const attachmentCache = new Map();

  async function tool(name, args) {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text;
    if (!text) throw new Error(`${name}: empty response`);
    const parsed = JSON.parse(text);
    if (!parsed.success) throw new Error(`${name} failed: ${text.slice(0, 400)}`);
    return parsed.data;
  }

  async function listAttachments(pageId) {
    if (!attachmentCache.has(pageId)) {
      const data = await tool('listWikiPageAttachments', { pageId });
      attachmentCache.set(pageId, data.items || []);
    }
    return attachmentCache.get(pageId);
  }

  async function rewriteMarkdownImages(pageId, markdownFile, body) {
    const re = /!\[([^\]]*)\]\(([^)]+)\)/g;
    const matches = [...body.matchAll(re)];
    if (matches.length === 0) return body;

    let result = body;
    const items = await listAttachments(pageId);

    for (const match of matches) {
      const full = match[0];
      const alt = match[1] || 'image';
      const src = match[2];
      const resolved = resolveImagePath(markdownFile, src);
      if (!resolved || !fs.existsSync(resolved)) {
        console.warn(`  skip missing image: ${src} (${markdownFile})`);
        continue;
      }

      const mimeType = mimeFromFile(resolved);
      if (!mimeType) continue;

      const fileName = path.basename(resolved);
      const sizeBytes = fs.statSync(resolved).size;
      const existing = findReusableAttachment(items, fileName, sizeBytes);
      let suggestedMarkup;

      if (existing) {
        suggestedMarkup = buildWikiImageFigureMarkup(existing.attachmentId, alt);
      } else {
        const uploaded = await tool('uploadWikiAttachment', {
          pageId,
          fileName,
          mimeType,
          contentBase64: fs.readFileSync(resolved).toString('base64'),
          alt,
        });
        items.push(uploaded.attachment);
        suggestedMarkup = uploaded.suggestedMarkup || buildWikiImageFigureMarkup(uploaded.attachment.attachmentId, alt);
      }

      result = result.replace(full, suggestedMarkup.trim());
    }

    return result;
  }

  async function indexWikiPages() {
    for (const q of ['wiki', 'release', 'quick', 'deployment', 'roadmap', 'faq', 'mcp', 'event', 'docs', 'home']) {
      const data = await tool('searchEverything', { q, workspaceId: WORKSPACE_ID, limit: 30 });
      for (const hit of data.hits || []) {
        if (hit.entityType === 'wiki') wikiIndex.set(hit.title.toLowerCase(), hit.entityId);
      }
    }
  }

  async function upsertByTitle(title, rawBody, markdownFile, parentId, preferredId) {
    const key = title.toLowerCase();
    let pageId = preferredId || wikiIndex.get(key);
    let updatedAt;

    if (pageId) {
      try {
        const got = await tool('getWikiPage', { pageId });
        updatedAt = got.page?.updatedAt;
      } catch {
        pageId = undefined;
      }
    }

    if (!pageId) {
      const createArgs = { workspaceId: WORKSPACE_ID, title, body: rawBody };
      if (parentId) createArgs.parentId = parentId;
      const created = await tool('createWikiPage', createArgs);
      pageId = created.page.id;
      updatedAt = created.page.updatedAt;
      wikiIndex.set(key, pageId);
    }

    const body = await rewriteMarkdownImages(pageId, markdownFile, rawBody);
    const args = { pageId, body };
    if (updatedAt) args.expectedUpdatedAt = updatedAt;
    const data = await tool('updateWikiPage', args);
    wikiIndex.set(key, data.page.id);
    const action = data.page.versionNumber === 1 ? 'created' : 'updated';
    return { action, id: data.page.id, title, version: data.page.versionNumber };
  }

  const results = [];

  await indexWikiPages();

  results.push(await upsertByTitle('Wiki Home', read('README.md'), 'README.md', undefined, README_PAGE_ID));

  for (const file of DOC_FILES) {
    const title = titleFromDocFile(file);
    const body = read(path.join('docs', file));
    results.push(await upsertByTitle(title, body, path.join('docs', file), DOCS_PARENT_ID));
  }

  const changelogRows = parseChangelogVersions();
  results.push(
    await upsertByTitle('Releases', buildReleasesIndexBody(changelogRows), 'CHANGELOG.md', undefined, RELEASES_PARENT_ID)
  );

  for (const ver of ['0.2.1', '0.2.0']) {
    const relPath = path.join('docs/releases', `${ver}.md`);
    const title = titleFromReleaseFile(`${ver}.md`);
    const body = read(relPath);
    results.push(await upsertByTitle(title, body, relPath, RELEASES_PARENT_ID));
  }

  await client.close();

  console.log('Demo wiki sync complete:\n');
  for (const r of results) {
    console.log(`  ${r.action.padEnd(7)} ${r.title} → ${r.id} (v${r.version})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
