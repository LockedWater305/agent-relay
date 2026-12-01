// Shared deterministic byte fixtures. No sockets, providers, or audio devices.
export const eventEndings=[
 ['LF',['\n']],['CRLF',['\r\n']],['CR',['\r']],
 ['mixed',['\n','\r\n','\r','\r']],
];
export function eventWire(name,data,ends){
 let n=0;const e=()=>ends[n++%ends.length];
 // A heartbeat/comment, then valid multiline JSON. Exercise every line boundary.
 const json=JSON.stringify(data),i=json.indexOf(':')+1;
 return ': keepalive'+e()+e()+'event: '+name+e()+'data: '+json.slice(0,i)+e()+'data: '+json.slice(i)+e()+e();
}
export async function writeEventBytes(write,text,bytewise){
 const bytes=new TextEncoder().encode(text);
 if(!bytewise)return write(bytes);
 for(const b of bytes){await write(Uint8Array.of(b));if(b===13)await write(new Uint8Array());}
}
