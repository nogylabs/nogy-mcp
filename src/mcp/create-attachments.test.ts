import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachments,createWithAttachments} from './create-attachments.js';
import {registerActivityOpsTools} from './activity-ops-tools.js';
import {operationForTool} from '../catalog/build-public-catalog.js';

const file={fileName:'check.txt',mimeType:'text/plain',contentBase64:'SGVsbG8='};
const created={success:true,data:{activity:{id:'a'},idempotent:false}};

test('malformed or unsupported files stop creation before the first upload',async()=>{
  assert.equal(attachments.safeParse([{...file,fileName:'../x'}]).success,false);
  assert.equal(attachments.safeParse([{...file,url:'https://example.test'}]).success,false);
  let count=0;
  for(const bad of [{...file,contentBase64:'!!!'},{...file,mimeType:'application/x-unsupported'}]){
    await assert.rejects(createWithAttachments('page',[file,bad],async()=>{count++},async()=>{count++}));
  }
  assert.equal(count,0);
});
test('unchanged legacy response, create failure and idempotent replay do not upload',async()=>{
  let count=0;
  const upload=async()=>{count++};
  assert.equal(await createWithAttachments('activity',undefined,async()=>created,upload),created);
  await assert.rejects(createWithAttachments('activity',[file],async()=>{throw Error('denied')},upload),/denied/);
  const result=await createWithAttachments('activity',[file],async()=>({...created,data:{...created.data,idempotent:true}}),upload);
  assert.equal(result.attachments[0].status,'skipped');
  assert.equal(count,0);
});
test('successful Wiki markup survives a partial or ambiguous failure',async()=>{
  const files=['first','second','third'].map(fileName=>({...file,fileName}));
  const result=await createWithAttachments('page',files,async()=>({success:true,data:{page:{id:'page'}}}),async(id,f)=>{
    assert.equal(id,'page');
    if(f.fileName==='second')throw Error('core 403: private');
    if(f.fileName==='third')throw Error('timeout');
    return {suggestedLinkMarkup:'[first](file)'};
  });
  assert.deepEqual(result.attachments.map((o:any)=>o.status),['uploaded','failed','unconfirmed']);
  assert.equal(result.attachments[0].result.suggestedLinkMarkup,'[first](file)');
  assert.match(result.guidance,/listWikiPageAttachments/);
  assert(!JSON.stringify(result).includes('private'));
});
test('activity multipart follows successful creation with the same credentials and no base64 in the parent',async t=>{
  let run:any;
  registerActivityOpsTools({registerTool:(name:string,_:unknown,fn:any)=>{if(name==='createActivity')run=fn}} as any,
    {coreUrl:'https://core.test'},()=>({authHeader:'Bearer example'}));
  const calls:any[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,init:any)=>{
    calls.push({url,...init});
    assert.equal(init.headers.authorization,'Bearer example');
    return Response.json(calls.length===1?created:{id:'linked'});
  });
  const input={summary:'Test',activityTypeKey:'TASK',workspaceId:'a'};
  const result=await run({...input,attachments:[file]},{});
  assert.deepEqual(JSON.parse(calls[0].body),input);
  assert.equal(calls[1].url,'https://core.test/api/activities/a/attachments');
  assert.equal(await calls[1].body.get('file').text(),'Hello');
  assert.equal(JSON.parse(result.content[0].text).attachments[0].status,'uploaded');
});
test('catalogue distinguishes a preview from writes',()=>{
  for(const name of ['addDeskRequestMessage','setWikiPublication','applyDeskSlaRuleChange'])
    assert.equal(operationForTool(name,{} as any),'write');
  assert.equal(operationForTool('previewDeskSlaRuleChange',{} as any),'read');
});
