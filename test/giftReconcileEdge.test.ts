import assert from 'node:assert/strict';
Deno.test('reconciliation replays authenticated historical events through finalization',async()=>{
 const fetchBefore=globalThis.fetch,serveBefore=Deno.serve;let handler:any;
 for(const [k,v]of Object.entries({SUPABASE_URL:'http://localhost',SUPABASE_SERVICE_ROLE_KEY:'test',SQUARE_ENVIRONMENT:'sandbox',SQUARE_LOCATION_ID:'location',SQUARE_MERCHANT_ID:'merchant',SQUARE_ACCESS_TOKEN:'test',GIFT_RECONCILE_SECRET:'test'}))Deno.env.set(k,v);
 Deno.serve=((fn:any)=>{handler=fn;})as typeof Deno.serve;
 let count=0;const requestId=crypto.randomUUID();
 globalThis.fetch=async(input,init)=>{const req=new Request(input,init);if(req.url.endsWith('/v2/events')){const body=await req.json();assert.ok(body.query.filter.created_at.start_at);assert.equal(body.query.sort.field,'DEFAULT');return Response.json({events:[{type:'payment.updated',merchant_id:'merchant',created_at:'2026-11-30T12:00:00Z',data:{object:{payment:{id:'payment',reference_id:'G-'+requestId,location_id:'location',status:'COMPLETED',amount_money:{amount:4500,currency:'USD'}}}}}]});}assert.ok(req.url.endsWith('/record_gift_payment'));count++;return Response.json(true);};
 try{await import('../supabase/functions/gift-reconcile/index.ts');assert.equal((await handler(new Request('http://localhost',{method:'POST',headers:{'X-Reconcile-Secret':'test'}}))).status,200);assert.equal(count,1);}finally{globalThis.fetch=fetchBefore;Deno.serve=serveBefore;}
});
