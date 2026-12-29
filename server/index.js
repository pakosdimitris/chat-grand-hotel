import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createStore } from './store.js';
import { ApiError, fail, validateRoom, validateQuote, validateCheckout, getSlots } from './validation.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const menu = JSON.parse(await readFile(resolve(root,'data/menu.json'),'utf8'));
const seed = JSON.parse(await readFile(resolve(root,'data/orders.seed.json'),'utf8'));
const STAGES = ['Order Received','Kitchen Preparing','On the Way','Delivered'];
const mime = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'};
const security = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const json = (res,status,value) => {
  res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
};
async function body(req) {
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) fail(400,'CONTENT_TYPE','Send application/json.');
  let size=0, chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>128*1024) fail(413,'BODY_TOO_LARGE','Request body is too large.');
    chunks.push(chunk);
  }
  try {return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch {fail(400,'INVALID_JSON','Malformed JSON request body.');}
}
function ownOrder(state,room,id) {
  const order=state.orders.find(o=>o.id===id && o.roomNumber===room);
  if(!order) fail(404,'ORDER_NOT_FOUND','Order was not found for this room.');
  return order;
}
export async function createApp({dataFile=process.env.DATA_FILE || resolve(root,'data/orders.json')}={}) {
  const store=await createStore(dataFile,seed);
  return http.createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,'http://localhost');
      const path=url.pathname;
      const method=req.method;
      // Same-origin only. No permissive CORS; reject browser cross-site mutations.
      if(method==='POST' && req.headers.origin) {
        let origin;
        try {origin=new URL(req.headers.origin);} catch {fail(403,'ORIGIN','Untrusted origin.');}
        if(origin.host!==req.headers.host || !['http:','https:'].includes(origin.protocol)) fail(403,'ORIGIN','Untrusted origin.');
      }
      if(path==='/api/menu' && method==='GET') return json(res,200,menu);
      if(path==='/api/kitchen' && method==='GET') return json(res,200,{open:true,estimate:'25–35 min',slots:getSlots(),serverTime:new Date().toISOString()});
      if(path==='/api/quote' && method==='POST') return json(res,200,validateQuote(await body(req),menu));
      const match=path.match(/^\/api\/rooms\/([^/]+)\/orders(?:\/([^/]+)(?:\/(cancel|advance))?)?$/);
      if(match) {
        const room=validateRoom(match[1]), id=match[2], action=match[3];
        if(!id && method==='GET') {
          const orders=await store.read(s=>s.orders.filter(o=>o.roomNumber===room).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
          return json(res,200,{orders,activeCount:orders.filter(o=>!['Delivered','Cancelled'].includes(o.status)).length});
        }
        if(!id && method==='POST') {
          const checkout=validateCheckout(await body(req),room,menu);
          const order=await store.mutate(s=>{
            const now=new Date().toISOString();
            const order={...checkout,id:'ORD-'+randomUUID().toUpperCase(),createdAt:now,updatedAt:now,status:STAGES[0],stage:0,timeline:[{status:STAGES[0],at:now}],cancelledAt:null};
            s.orders.push(order);
            return order;
          });
          return json(res,201,{order});
        }
        if(id && !action && method==='GET') return json(res,200,{order:await store.read(s=>ownOrder(s,room,id))});
        if(id && action && method==='POST') {
          const order=await store.mutate(s=>{
            const order=ownOrder(s,room,id);
            const now=new Date().toISOString();
            if(action==='cancel') {
              if(order.status!=='Order Received') fail(409,'CANCEL_FORBIDDEN','Only newly received orders can be cancelled.');
              order.status='Cancelled'; order.cancelledAt=now;
            } else {
              if(order.status==='Cancelled' || order.stage>=3) fail(409,'ADVANCE_FORBIDDEN','This order is already closed.');
              order.stage+=1; order.status=STAGES[order.stage];
            }
            order.updatedAt=now; order.timeline.push({status:order.status,at:now});
            return order;
          });
          return json(res,200,{order});
        }
        fail(405,'METHOD_NOT_ALLOWED','Method not allowed.');
      }
      if(path.startsWith('/api/')) fail(404,'NOT_FOUND','API endpoint not found.');
      if(!['GET','HEAD'].includes(method)) fail(405,'METHOD_NOT_ALLOWED','Method not allowed.');
      const publicRoot = path.startsWith('/shared/')?resolve(root,'shared'):resolve(root,'public');
      const relative=path.startsWith('/shared/')?path.slice(8):path==='/'?'index.html':decodeURIComponent(path.slice(1));
      const file=resolve(publicRoot,relative);
      if(!file.startsWith(publicRoot+sep) || !mime[extname(file)]) fail(404,'NOT_FOUND','File not found.');
      let info;try {info=await stat(file);}catch {fail(404,'NOT_FOUND','File not found.');}
      if(!info.isFile()) fail(404,'NOT_FOUND','File not found.');
      const data=await readFile(file);
      res.writeHead(200,{...security,'Content-Type':mime[extname(file)],'Content-Length':data.length,'Cache-Control':'no-cache'});
      res.end(method==='HEAD'?undefined:data);
    } catch(error) {
      if(res.headersSent) {res.end();return;}
      if(error instanceof URIError) return json(res,400,{error:{code:'INVALID_URL',message:'Invalid URL.',fields:{}}});
      if(error instanceof ApiError) return json(res,error.status,{error:{code:error.code,message:error.message,fields:error.fields}});
      process.stderr.write('Request failed: '+(error.code||error.name)+'\n');
      json(res,500,{error:{code:'SERVER_ERROR',message:'Something went wrong. Please try again.',fields:{}}});
    }
  });
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT||3000);
  const host=process.env.HOST||'127.0.0.1';
  const app=await createApp();
  app.listen(port,host,()=>console.log('ChatGPT Grand Hotel — In-Room Dining: http://'+host+':'+port));
}
