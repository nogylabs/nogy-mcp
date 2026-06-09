import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

async function main() {
  const auth = process.env.MCP_AUTHORIZATION || '';
  const pat = process.env.MCP_PAT || '';
  let url = new URL(process.env.MCP_URL || 'http://localhost:3100/mcp');

  const transportOptions: { requestInit?: { headers: Record<string, string> } } = {};

  if (auth) {
    transportOptions.requestInit = { headers: { authorization: auth } };
    console.log('smoke mode: Authorization header');
  } else if (pat) {
    url.searchParams.set('pat', pat);
    console.log('smoke mode: URL ?pat= (headerless)');
  } else if (url.searchParams.has('pat')) {
    console.log('smoke mode: URL ?pat= from MCP_URL');
  } else {
    throw new Error(
      'Set MCP_AUTHORIZATION="Bearer <PAT>" or MCP_PAT=<ng_pat_*> (optional MCP_URL base, default http://localhost:3100/mcp)',
    );
  }

  const client = new Client({ name: 'nogira-mcp-smoke', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(url, transportOptions);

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
