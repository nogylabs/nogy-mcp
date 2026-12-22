import {createHash} from 'node:crypto';
import {z} from 'zod';
import {desk,deskPath,staffTools,type StaffArgs} from './staff-core-fetch.js';

type Option={id:string;label:string};
export function resolveOption(options:Option[],value:string){
  const exact=options.find(o=>o.id===value);
  if(exact)return exact.id;
  const matches=options.filter(o=>o.label.trim().toLowerCase()===value.trim().toLowerCase());
  if(matches.length!==1)throw new Error('Unknown or ambiguous desk option. Supply an exact desk option ID.');
  return matches[0].id;
}
const choice=z.string().trim().min(1).max(200);
export function registerDeskSla(...args:StaffArgs){
  const register=staffTools(args);
  register('testDeskSlaRules','Test the current SLA rules by desk option ID or label. Use __NONE__ for no organisation. Returns both winning targets and calendar.',z.object({
    ...desk,requestType:choice,priority:choice.optional(),organisation:choice.optional()
  }),async(a,core)=>{
    const path=deskPath(a)+'/desk';
    const {options,workingHours}=await core(path,{body:{action:'listSlaRules'}});
    const inputs={requestTypeId:resolveOption(options.requestTypeIds,a.requestType),
      priorityKey:a.priority?resolveOption(options.priorityKeys,a.priority):null,
      organizationPortalId:resolveOption(options.organizationPortalIds,a.organisation??'__NONE__')};
    const {matched}=await core(path,{body:{action:'testSlaRules',...inputs}});
    return {inputs,options,workingHours,matched:{response:matched.response??null,resolution:matched.resolution??null}};
  });
  const minutes=z.number().int().min(1).max(525600).nullable().optional();
  const proposal=z.object({
    ...desk,operation:z.enum(['create','edit','enable','disable']),ruleId:choice.optional(),
    name:choice.optional(),requestTypeIds:z.array(choice).optional(),priorityKeys:z.array(choice).optional(),
    organizationPortalIds:z.array(choice).optional(),responseMinutes:minutes,resolutionMinutes:minutes,
    business:z.boolean().optional(),cases:z.array(z.object({
      requestTypeId:choice,priorityKey:choice.nullable().optional(),organizationPortalId:choice.nullable().optional()
    }).strict()).min(1).max(10)
  }).strict();
  const preview=async(a:z.infer<typeof proposal>,core:import('./staff-core-fetch.js').Core)=>{
    const {workspaceId,portalId,...input}=a;
    const result=await core(deskPath(a)+'/desk',{body:{action:'previewSlaRuleChange',...input}});
    const fingerprint=createHash('sha256').update(JSON.stringify([a,result])).digest('hex');
    return {...result,fingerprint};
  };
  register('previewDeskSlaRuleChange','Dry run one SLA rule change. Use IDs from testDeskSlaRules. Create before the final default, or edit/enable/disable by saved rule ID. Show winners and shadowing for 1–10 cases. No saves.',proposal,preview);
  register('applyDeskSlaRuleChange','Only after user confirms the exact preview. Repeat its inputs, baseRevision and fingerprint. Rechecks before save and retests samples. Existing clocks stay unchanged.',
    proposal.extend({baseRevision:z.number().int().nonnegative(),fingerprint:z.string().regex(/^[0-9a-f]{64}$/)}),
    async({baseRevision,fingerprint,...a},core)=>{
      const reviewed=await preview(proposal.parse(a),core);
      if(reviewed.baseRevision!==baseRevision||reviewed.fingerprint!==fingerprint)
        throw new Error('Conflict. Preview the SLA change again before saving.');
      const path=deskPath(a)+'/desk';
      const saved=await core(path,{revision:baseRevision,body:{action:'saveSlaRules',rules:reviewed.rules}});
      const results=[];
      for(const sample of reviewed.cases){
        try{
          const {matched}=await core(path,{body:{action:'testSlaRules',...sample.inputs}});
          results.push({inputs:sample.inputs,matched});
        }catch{
          results.push({inputs:sample.inputs,error:'Saved, but retest failed. Run testDeskSlaRules again.'});
        }
      }
      return {saved:true,revision:saved.portal.revision,rules:saved.rules,cases:results};
    });
}
