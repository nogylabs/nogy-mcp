import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

async function main() {
  const url = new URL(process.env.MCP_URL || 'http://localhost:3100/mcp');
  const auth = process.env.MCP_AUTHORIZATION || '';
  if (!auth) {
    throw new Error('Missing MCP_AUTHORIZATION (e.g. "Bearer <PAT>")');
  }

  const client = new Client({ name: 'nogira-mcp-smoke', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: {
      headers: { authorization: auth },
    },
  });

  await client.connect(transport);

  const tools = await client.listTools();
  console.log('tools:', tools.tools.map((t) => t.name).sort());

  const res = await client.callTool({ name: 'searchEverything', arguments: { q: 'test', limit: 5 } });
  console.log('searchEverything:', JSON.stringify(res, null, 2).slice(0, 2000));

  await client.close();
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
});

