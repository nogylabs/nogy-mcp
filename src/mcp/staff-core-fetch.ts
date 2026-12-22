import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';

export type StaffArgs = [McpServer,{coreUrl:string},(extra:any)=>{authHeader:string|undefined}];
type Options = {body?:unknown;revision?:number;key?:string};
export type Core = (path:string,options?:Options)=>Promise<any>;
export const desk={workspaceId:z.string().uuid(),portalId:z.string().uuid()};
export const deskPath=(a:{workspaceId:string;portalId:string})=>'/api/workspaces/'+a.workspaceId+'/portals/'+a.portalId;

export function staffTools([server,client,auth]:StaffArgs){
  return (name:string,description:string,schema:z.ZodObject<any>,run:(a:any,core:Core)=>Promise<unknown>)=>{
    server.registerTool(name,{description:description+' Uses caller PAT permissions. Inaccessible records remain hidden.',inputSchema:schema},async(args,extra)=>{
      const token=auth(extra).authHeader;
      if(!token)throw new Error('Authentication required');
      const core:Core=async(path,{body,revision,key}={})=>{
        const response=await fetch(new URL(path,client.coreUrl).toString(),{
          method:body===undefined?'GET':'POST',redirect:'error',
          headers:{authorization:token,...(body!==undefined?{'Content-Type':'application/json'}:{}),
            ...(revision!==undefined?{'If-Match':String(revision)}:{}),...(key?{'Idempotency-Key':key}:{})},
          body:body===undefined?undefined:JSON.stringify(body)
        });
        if(response.status===204)return null;
        const data=await response.json().catch(()=>null) as any;
        if(!response.ok)throw new Error('Core '+response.status+' '+(typeof data?.error==='string'?data.error.slice(0,350):'Request failed'));
        if(data===null)throw new Error('Invalid Core response');
        return data;
      };
      const result=await run(schema.parse(args),core);
      return {content:[{type:'text' as const,text:JSON.stringify(result)}]};
    });
  };
}
