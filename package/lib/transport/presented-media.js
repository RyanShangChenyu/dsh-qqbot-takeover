import { realpath, stat, readFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, resolve } from 'node:path';

const IMAGE_LIMIT=20*1024*1024, VIDEO_LIMIT=100*1024*1024;
function format(bytes,ext){
 const s=(start,end)=>bytes.subarray(start,end).toString('ascii');
 if(ext==='.png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image';
 if(['.jpg','.jpeg'].includes(ext)&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image';
 if(ext==='.gif'&&['GIF87a','GIF89a'].includes(s(0,6)))return 'image';
 if(ext==='.webp'&&s(0,4)==='RIFF'&&s(8,12)==='WEBP')return 'image';
 if(ext==='.bmp'&&s(0,2)==='BM')return 'image';
 if(['.mp4','.mov'].includes(ext)&&s(4,8)==='ftyp')return 'video';
 if(ext==='.avi'&&s(0,4)==='RIFF'&&s(8,12)==='AVI ')return 'video';
 if(['.mkv','.webm'].includes(ext)&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'video';
 return undefined;
}
export function mediaKind(path){
 const ext=extname(path).toLowerCase();
 return ['.png','.jpg','.jpeg','.gif','.webp','.bmp'].includes(ext)?'image':['.mp4','.mov','.avi','.mkv','.webm'].includes(ext)?'video':undefined;
}
export async function readPresentedMedia(cwd,input){
 if(typeof cwd!=='string'||!isAbsolute(cwd)||typeof input!=='string'||!input.trim()||/^(?:https?|file):\/\//i.test(input))throw Error('not local workspace media');
 const kind=mediaKind(input);if(!kind)throw Error('not image or video');
 const root=await realpath(cwd), file=await realpath(resolve(root,input));
 const rel=relative(root,file);if(!rel||rel==='..'||rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))||isAbsolute(rel))throw Error('outside workspace');
 if(mediaKind(file)!==kind)throw Error('extension mismatch');
 const a=await stat(file),limit=kind==='image'?IMAGE_LIMIT:VIDEO_LIMIT;
 if(!a.isFile()||a.size<8||a.size>limit)throw Error('not regular media or size exceeded');
 const bytes=await readFile(file);
 if(bytes.length!==a.size||bytes.length>limit||format(bytes,extname(file).toLowerCase())!==kind)throw Error('media format mismatch');
 return {kind,bytes,name:basename(file)};
}
