import {z} from 'zod';
import {staffTools,type StaffArgs} from './staff-core-fetch.js';
const page={workspaceId:z.string().uuid(),pageId:z.string().uuid()};
const visibility=(a:any)=>'/api/workspaces/'+a.workspaceId+'/portals/documentation/visibility/'+a.pageId;
export function registerWikiPublication(...args:StaffArgs){
  const register=staffTools(args);
  register('getWikiPublicationStatus','Review page publication, reader URL, branch size, limit, digest and revision. Published content also depends on portal enabled state and access.',z.object(page),
    async(a,core)=>core(visibility(a)));

  register('setWikiPublication','After getWikiPublicationStatus, confirm the page, audience, new visibility and selected page count with the user before writing. Subpages are opt-in. Refresh status on conflict.',z.object({
    ...page,published:z.boolean(),includeSubpages:z.boolean().default(false),
    revision:z.number().int().nonnegative(),digest:z.string().regex(/^[a-f0-9]{64}$/)
  }),async(a,core)=>{
    const path=visibility(a), current=await core(path);
    if(current.digest!==a.digest||current.revision!==a.revision)throw new Error('Conflict. Preview the page again.');
    const selected=a.includeSubpages?1+current.descendants:1;
    if(selected>current.limit)throw new Error('Select a smaller branch of up to '+current.limit+' pages.');
    if(a.published===current.published)return {...current,changed:false,selected,
      message:selected===1?'Page already has this visibility.':'Root already has this visibility. Descendants were not changed.'};
    const result=await core(path,{revision:a.revision,body:{published:a.published,digest:a.digest,includeSubpages:a.includeSubpages}});
    return {...result,selected,changed:true};
  });
}
