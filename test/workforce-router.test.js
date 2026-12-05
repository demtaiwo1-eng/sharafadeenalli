const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkforceRouter, hashPassword, verifyPassword, hashToken, normaliseEmail } = require("../src/workforce/router");

function mockExpress() {
  const routes=[];
  const router={
    get:(path,...handlers)=>routes.push({method:"GET",path,handlers}),
    post:(path,...handlers)=>routes.push({method:"POST",path,handlers}),
    patch:(path,...handlers)=>routes.push({method:"PATCH",path,handlers}),
    use:(...handlers)=>routes.push({method:"USE",path:"*",handlers})
  };
  return {Router:()=>router,routes};
}
function response() {
  return {statusCode:200,body:null,headers:{},status(code){this.statusCode=code;return this;},set(k,v){this.headers[k]=v;return this;},json(body){this.body=body;return this;}};
}

test("workforce passwords use salted scrypt hashes and verify without storing plaintext",async()=>{
  const password="CampTech-Strong-Password-2026!";
  const encoded=await hashPassword(password);
  assert.match(encoded,/^scrypt\$16384\$8\$1\$/);
  assert.notEqual(encoded,password);
  assert.equal(await verifyPassword(password,encoded),true);
  assert.equal(await verifyPassword("wrong-password",encoded),false);
});

test("session token hashes are deterministic and email normalisation is stable",()=>{
  assert.equal(hashToken("opaque-token"),hashToken("opaque-token"));
  assert.notEqual(hashToken("opaque-token"),"opaque-token");
  assert.equal(normaliseEmail("  OWNER@Example.COM "),"owner@example.com");
});

test("workforce router exposes login, bootstrap, assignment and review endpoints",()=>{
  const express=mockExpress();
  createWorkforceRouter({express,pool:{},bootstrapToken:"bootstrap-secret"});
  const paths=express.routes.map(route=>route.method+" "+route.path);
  for(const expected of ["GET /status","POST /bootstrap","POST /login","GET /me","GET /overview","GET /agents","GET /assignments","POST /assignments","POST /assignments/:id/reports","POST /assignments/:id/reviews","GET /audit"]) {
    assert.ok(paths.includes(expected),expected);
  }
});

test("bootstrap rejects a request without the existing server-side admin token",async()=>{
  const express=mockExpress();
  let databaseTouched=false;
  createWorkforceRouter({express,pool:{query:async()=>{databaseTouched=true;}},bootstrapToken:"server-secret"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/bootstrap");
  const res=response();
  await route.handlers[0]({get:()=>"",body:{}},res,error=>{throw error;});
  assert.equal(res.statusCode,401);
  assert.equal(res.body.error,"bootstrap_unauthorized");
  assert.equal(databaseTouched,false);
});

test("bootstrap creates the first owner and returns a one-time session token",async()=>{
  const express=mockExpress();
  let storedPasswordHash=null,sessionInsert=null,bootstrapped=false;
  const client={
    async query(sql,params=[]) {
      if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK"||sql.includes("pg_advisory_xact_lock"))return {rows:[],rowCount:0};
      if(sql.includes("SELECT id FROM workforce_users"))return {rows:bootstrapped?[{id:1}]:[],rowCount:bootstrapped?1:0};
      if(sql.includes("INSERT INTO workforce_users")) {
        storedPasswordHash=params[2];bootstrapped=true;
        return {rows:[{id:1,email:params[0],display_name:params[1],role:"owner"}],rowCount:1};
      }
      return {rows:[],rowCount:1};
    },
    release(){}
  };
  const pool={connect:async()=>client,query:async(sql,params=[])=>{
    if(sql.includes("INSERT INTO workforce_sessions"))sessionInsert=params;
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"server-secret"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/bootstrap");
  const res=response();
  await route.handlers[0]({get:()=> "Bearer server-secret",body:{email:"OWNER@EXAMPLE.COM",displayName:"CampTech Owner",password:"A-secure-owner-password-2026"}},res,error=>{throw error;});
  assert.equal(res.statusCode,200);
  assert.equal(res.body.user.role,"owner");
  assert.equal(res.body.user.email,"owner@example.com");
  assert.ok(res.body.token);
  assert.equal(res.headers["Cache-Control"],"no-store");
  assert.ok(sessionInsert);
  assert.equal(await verifyPassword("A-secure-owner-password-2026",storedPasswordHash),true);
});
