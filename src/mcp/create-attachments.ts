import {z} from 'zod';
import {envNogy} from '../config/nogy-env.js';

export function uploadMaxBytes(){
  const value=Number(envNogy(process.env,'UPLOAD_MAX_BYTES'));
  return Number.isFinite(value)&&value>0?value:15*1024*1024;
}
const file=z.object({
  fileName:z.string().trim().min(1).max(255).regex(/^[^/\\\x00-\x1f\x7f]+$/),
  mimeType:z.string().trim().regex(/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/),
  contentBase64:z.string().min(1).describe('Raw base64 bytes without a data URL prefix')
}).strict();
export const attachments=z.array(file).max(20).optional();
type FileInput=z.infer<typeof file>;
const wikiMime=new Set(['image/jpeg','image/png','image/gif','image/webp','application/pdf','text/plain','text/markdown']);

export async function createWithAttachments(
  kind:'activity'|'page', files:FileInput[]|undefined,
  create:()=>Promise<any>, upload:(id:string,file:FileInput)=>Promise<unknown>
){
  if(!files?.length)return create();
  const max=uploadMaxBytes();
  let total=0;
  for(const item of files){
    if(item.fileName==='.'||item.fileName==='..')throw new Error('Supply a file name without a path.');
    if(kind==='page'&&!wikiMime.has(item.mimeType.toLowerCase()))throw new Error('Unsupported Wiki attachment type.');
    const raw=item.contentBase64;
    if(raw.length>4*Math.ceil(max/3))throw new Error('Attachment exceeds upload limit.');
    const bytes=Buffer.from(raw,'base64');
    const canonical=bytes.toString('base64');
    if(!bytes.length||(canonical!==raw&&canonical.replace(/=+$/,'')!==raw))throw new Error('Invalid attachment base64.');
    total+=bytes.length;
    if(total>max)throw new Error('Combined attachments exceed upload limit. Upload separately.');
  }
  const result=await create();
  const id=result?.data?.[kind]?.id;
  if(!result?.success||!id)throw new Error('Creation not confirmed. Check for an existing record before retrying. No uploads attempted.');
  const outcomes=[];
  for(const item of files){
    const {fileName}=item;
    if(result.data.idempotent){
      outcomes.push({fileName,status:'skipped',reason:'Replayed creation'});
      continue;
    }
    try{
      const uploaded=await upload(id,item);
      outcomes.push({fileName,status:'uploaded',result:uploaded});
    }catch(error){
      const status=error instanceof Error?/^core (\d{3})/.exec(error.message)?.[1]:undefined;
      outcomes.push({fileName,status:status&&status.startsWith('4')?'failed':'unconfirmed',httpStatus:status});
    }
  }
  const retry=kind==='page'?'listWikiPageAttachments then uploadWikiAttachment':'listActivityAttachments then uploadActivityAttachment';
  return {...result,attachments:outcomes,...(outcomes.some(o=>o.status!=='uploaded')?
    {guidance:'Parent exists. Use '+retry+' for missing files only. Do not create the parent again.'}:{})};
}
