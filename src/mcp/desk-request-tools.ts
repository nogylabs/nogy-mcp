import {z} from 'zod';
import {desk,deskPath,staffTools,type StaffArgs} from './staff-core-fetch.js';

const request={...desk,publicRef:z.string().uuid()};
const threadPath=(a:any)=>deskPath(a)+'/queue/'+a.publicRef;
const term=z.string().trim().min(1).max(120).optional();
export function registerDeskRequests(...args:StaffArgs){
  const register=staffTools(args);
  register('searchDeskRequests','Search staff requests across accessible desks. Workspace is key or ID. Queue requires workspace. Defaults to next 5 upcoming first responses. Use ANY for all, DUE for overdue running clocks. Today uses the working calendar zone. Repeat filters with cursor.',z.object({
    workspace:term,queue:term,assignment:z.enum(['unassigned','mine','any']).optional(),
    filter:z.enum(['All','Mine','Unassigned','At risk','Breached','Open','Waiting for customer']).optional(),
    search:term,status:term,goal:z.enum(['response','resolution']).optional(),
    clockState:z.enum(['UPCOMING','ANY','MISSING','RUNNING','PAUSED','FINISHED','BREACHED','MET','EXCLUDED','UNANSWERED','DUE']).optional(),
    today:z.boolean().optional(),dueFrom:z.string().datetime({offset:true}).optional(),dueTo:z.string().datetime({offset:true}).optional(),
    limit:z.number().int().min(1).max(20).optional(),cursor:z.string().max(1024).optional()
  }),async(a,core)=>core('/api/portals/staff/requests?'+new URLSearchParams(a)));
  register('getDeskRequest','Read one staff request, answers, SLA fields and latest 20 messages. INTERNAL notes are private. Pass next as messageCursor for older messages.',z.object({
    ...request,messageCursor:z.string().min(1).max(200).optional()
  }),async(a,core)=>{
    const thread=await core(threadPath(a));
    const end=a.messageCursor?thread.messages.findIndex((m:any)=>m.id===a.messageCursor):thread.messages.length;
    if(end<0)throw new Error('Message cursor changed. Refresh the thread.');
    const activity=await core('/api/activities/'+encodeURIComponent(thread.activityId));
    const messages=thread.messages.slice(Math.max(0,end-20),end);
    return {...a,activityKey:thread.activityKey,summary:activity.summary,status:activity.currentStatus,
      assignee:activity.assignee,staffPath:activity.canonicalPath,answers:thread.answers,
      clocks:activity.fields.filter((f:any)=>f.fieldType==='SLA'),messages,hasOlder:end>20,next:end>20?messages[0].id:null};
  });

  register('addDeskRequestMessage','Preview the request key, audience and exact body to the user. Send only after confirmation. PUBLIC replies reach customers. INTERNAL notes stay private. Reuse the same key only for identical retries.',z.object({
    ...request,audience:z.enum(['PUBLIC','INTERNAL']),body:z.string().trim().min(1).max(10000),
    idempotencyKey:z.string().regex(/^[A-Za-z0-9-]{16,100}$/)
  }),async(a,core)=>{
    const path=threadPath(a);
    const thread=await core(path);
    const activity=await core('/api/activities/'+encodeURIComponent(thread.activityId));
    await core(path,{body:{audience:a.audience,body:a.body},key:a.idempotencyKey});
    return {acknowledged:true,publicRef:a.publicRef,activityKey:thread.activityKey,staffPath:activity.canonicalPath,audience:a.audience};
  });
}
