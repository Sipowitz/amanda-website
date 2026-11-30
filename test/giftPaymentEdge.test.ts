import assert from "node:assert/strict";
Deno.test("Square checkout recovers reference after network loss and routes signed callbacks",async()=>{
 const originalFetch=globalThis.fetch,serve=Deno.serve;
 const handlers:Array<(request:Request)=>Promise<Response>>=[];
 const attempt=crypto.randomUUID(),location="shop",merchant="merchant";
 const url="http://localhost/square-webhook";
 const vars={SUPABASE_URL:"http://localhost:54321",SUPABASE_SERVICE_ROLE_KEY:"test",SQUARE_ENVIRONMENT:"sandbox",SQUARE_LOCATION_ID:location,SQUARE_MERCHANT_ID:merchant,SQUARE_ACCESS_TOKEN:"test",SQUARE_WEBHOOK_SIGNATURE_KEY:"signature",SQUARE_WEBHOOK_NOTIFICATION_URL:url};
 for(const [key,value] of Object.entries(vars))Deno.env.set(key,value);
 Deno.serve=((fn:typeof handlers[number])=>{handlers.push(fn);}) as typeof Deno.serve;
 let paymentBody:any,finalized=0;
 globalThis.fetch=async(input,init)=>{
 const req=new Request(input,init);
 if(req.url.endsWith("/gift_attempt"))return Response.json({amount:4500,currency:"USD",status:"reserved"});
 if(req.url.endsWith("/v2/payments")){paymentBody=await req.json();throw new TypeError("Connection lost");}
 if(req.url.endsWith("/record_gift_payment")){const args=await req.json();assert.equal(args.p_request,attempt);assert.equal(args.p_amount,4500);finalized++;return Response.json(true);}
 throw Error("Unexpected network call");
 };
 try{
 await import("../supabase/functions/gift-payment/index.ts");
 await import("../supabase/functions/square-webhook/index.ts");
 const pay=await handlers[0](new Request("http://localhost",{method:"POST",headers:{origin:"http://localhost:5173"},body:JSON.stringify({action:"submit",requestId:attempt,token:"a".repeat(64),amount:1,source:"sandbox-token"})}));
 assert.equal(pay.status,503);assert.equal(paymentBody.amount_money.amount,4500);assert.equal(paymentBody.reference_id,"G-"+attempt);
 const event=JSON.stringify({merchant_id:merchant,event_id:"event",type:"payment.updated",data:{object:{payment:{reference_id:paymentBody.reference_id,id:"pay",location_id:location,amount_money:paymentBody.amount_money,status:"COMPLETED"}}}});
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode("signature"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(url+event)))));
 const hook=(sig:string)=>handlers[1](new Request(url,{method:"POST",headers:{"x-square-hmacsha256-signature":sig,"square-environment":"sandbox"},body:event}));
 assert.equal((await hook("invalid")).status,403);assert.equal(finalized,0);
 assert.equal((await hook(signature)).status,200);assert.equal(finalized,1);
 }finally{globalThis.fetch=originalFetch;Deno.serve=serve;}
});
