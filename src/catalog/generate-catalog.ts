import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPublicCatalog } from './build-public-catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, '..', '..', 'public');

const hint = (process.env.MCP_PUBLIC_BASE_URL || '').trim() || undefined;
const { mcp, tools } = buildPublicCatalog({ publicBaseUrlHint: hint });

mkdirSync(publicDir, { recursive: true });
writeFileSync(join(publicDir, 'mcp.json'), `${JSON.stringify(mcp, null, 2)}\n`, 'utf8');
writeFileSync(join(publicDir, 'tools.json'), `${JSON.stringify(tools, null, 2)}\n`, 'utf8');

// eslint-disable-next-line no-console
console.log(`Wrote ${publicDir}/mcp.json and tools.json (${tools.toolCount} tools)`);
