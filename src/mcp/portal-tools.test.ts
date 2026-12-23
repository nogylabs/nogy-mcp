import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {registerWorkspaceCreateTools} from './workspace-create-tools.js';
import {registerDeskRequests} from './desk-request-tools.js';
import {registerDeskSla} from './desk-sla-tools.js';
import {registerWikiPublication} from './wiki-publication-tools.js';

const id='98232f74-bd89-40cb-a286-77309774f415';
test('workspace discovery and creation support both portal types with Core defaults', async t => {
  const server = new McpServer({name: 'test', version: '1'});
  registerWorkspaceCreateTools(server, {coreUrl: 'https://core.test'}, () => ({authHeader: 'Bearer example'}));
  const client = new Client({name: 'test', version: '1'});
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  await client.connect(local);
  t.after(async () => { await client.close(); await server.close(); });
  const calls = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://core.test/api/workspaces');
    assert.equal(init.method, 'POST');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer example');
    return Response.json({workspace: JSON.parse(String(init.body))}, {status: 201});
  });
  const tool = (await client.listTools()).tools.find(entry => entry.name === 'createWorkspace');
  const schema = tool?.inputSchema.properties?.type as {enum: string[]};
  for (const type of ['DOCUMENTATION', 'SERVICE_DESK']) {
    assert.ok(schema.enum.includes(type));
    const args = {name: 'Support', key: 'DESK', type, ownerId: id};
    const result = await client.callTool({name: 'createWorkspace', arguments: args});
    const [content] = result.content as Array<{text: string}>;
    assert.deepEqual(JSON.parse(content.text), {workspace: args});
  }
  const invalid = await client.callTool({name: 'createWorkspace', arguments: {name: 'Test', key: 'TEST', type: 'UNKNOWN'}});
  assert.equal(invalid.isError, true);
  assert.equal(calls.mock.callCount(), 2);
});

const desk={workspaceId:id,portalId:id}, request={...desk,publicRef:id}, page={workspaceId:id,pageId:id};
function mock(t:any,...responses:any[]){
  const calls:any[]=[],handlers:any={};
  const server:any={registerTool:(name:string,_:unknown,fn:any)=>handlers[name]=fn};
  for(const register of [registerDeskRequests,registerDeskSla,registerWikiPublication])
    register(server,{coreUrl:'https://core.test'},()=>({authHeader:'Bearer example'}));
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    assert.equal(init.headers.authorization,'Bearer example');
    calls.push({url,...init,body:init.body&&JSON.parse(init.body)});
    const data=responses.shift();
    return data instanceof Response?data:Response.json(data);
  });
  return {calls,run:async(name:string,input:any)=>JSON.parse((await handlers[name](input,{})).content[0].text)};
}
test('staff denial stops activity fallback and strips sensitive error details',async t=>{
  const {calls,run}=mock(t,Response.json({error:'Denied',detail:'secret'},{status:403}));
  await assert.rejects(run('getDeskRequest',request),{message:'Core 403 Denied'});
  assert.equal(calls.length,1);
});
test('staff search is one scoped call and history is labelled and paged newest first',async t=>{
  const thread={activityId:id,messages:Array.from({length:22},(_,i)=>({id:String(i),audience:i%2?'PUBLIC':'INTERNAL'}))};
  const {calls,run}=mock(t,{},thread,{fields:[]},thread,{fields:[]});
  await run('searchDeskRequests',{workspace:'Desk',search:'a & b'});
  assert.match(calls[0].url,/staff\/requests\?workspace=Desk&search=a\+%26\+b/);
  const a=await run('getDeskRequest',request);
  assert.equal(a.messages.length,20);
  assert.equal(a.messages[0].audience,'INTERNAL');
  assert.equal((await run('getDeskRequest',{...request,messageCursor:a.next})).messages.length,2);
});
test('reject ambiguous options, distinguish no organisation and show both winners',async t=>{
  const options={requestTypeIds:[{id,label:'Help'}],organizationPortalIds:[{id:'__NONE__',label:'None'}]};
  const {run,calls}=mock(t,{options},{matched:{}},{options:{...options,requestTypeIds:[...options.requestTypeIds,...options.requestTypeIds]}});
  const a={...desk,requestType:'help'};
  assert.deepEqual((await run('testDeskSlaRules',a)).matched,{response:null,resolution:null});
  assert.equal(calls[1].body.organizationPortalId,'__NONE__');
  await assert.rejects(run('testDeskSlaRules',a),/ambiguous/);
});
test('wiki publication does not imply enabled portal',async t=>{
  const {run}=mock(t,{published:true,enabled:false});
  assert.deepEqual(await run('getWikiPublicationStatus',page),{published:true,enabled:false});
});
test('reply preserves explicit audience, idempotency key and handles HTTP 204',async t=>{
  const {run,calls}=mock(t,{activityId:id},{canonicalPath:'/staff'},new Response(null,{status:204}));
  const a={...request,body:'Staff only',idempotencyKey:id};
  await assert.rejects(run('addDeskRequestMessage',a));
  assert.equal(calls.length,0);
  const result=await run('addDeskRequestMessage',{...a,audience:'INTERNAL'});
  assert.equal(result.staffPath,'/staff');
  assert.deepEqual(calls[2].body,{audience:'INTERNAL',body:a.body});
  assert.equal(calls[2].headers['Idempotency-Key'],id);
});
test('publication rechecks revision, digest, branch size, unchanged root and opt-in scope',async t=>{
  const input={...page,published:true,revision:4,digest:'a'.repeat(64)};
  const current={...input,published:false,limit:2,descendants:2};
  const {run,calls}=mock(t,current,current,current,{...current,published:true,descendants:1},current,input);
  const name='setWikiPublication';
  await assert.rejects(run(name,{...input,revision:3}),/Conflict/);
  await assert.rejects(run(name,{...input,digest:'b'.repeat(64)}),/Conflict/);
  await assert.rejects(run(name,{...input,includeSubpages:true}),/smaller/);
  assert.equal((await run(name,{...input,includeSubpages:true})).changed,false);
  assert.equal((await run(name,input)).changed,true);
  assert.equal(calls.filter(c=>c.method==='POST').length,1);
  assert.equal(calls[5].headers['If-Match'],'4');
  assert.equal(calls[5].body.includeSubpages,false);
});
test('apply rebuilds preview, detects changed proposals, saves once and retests',async t=>{
  const input={...desk,operation:'create',name:'Urgent',priorityKeys:['P1'],responseMinutes:20,cases:[{requestTypeId:id}]};
  const preview={baseRevision:4,rules:[{name:'Urgent'},{name:'Default'}],cases:[{inputs:input.cases[0]}]};
  const {calls,run}=mock(t,preview,preview,{...preview,baseRevision:5},preview,{portal:{revision:5},rules:preview.rules},{matched:{}});
  const result=await run('previewDeskSlaRuleChange',input);
  const confirm={...input,baseRevision:4,fingerprint:result.fingerprint};
  await assert.rejects(run('applyDeskSlaRuleChange',{...confirm,name:'Other'}),/Conflict/);
  await assert.rejects(run('applyDeskSlaRuleChange',confirm),/Conflict/);
  assert.equal((await run('applyDeskSlaRuleChange',confirm)).revision,5);
  assert.equal(calls[4].headers['If-Match'],'4');
  assert.deepEqual(calls[4].body.rules,preview.rules);
  assert.equal(calls[5].body.action,'testSlaRules');
  assert.equal(calls.filter(c=>c.body.action==='saveSlaRules').length,1);
});
