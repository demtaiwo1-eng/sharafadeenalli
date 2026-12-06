const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkforceRouter, hashPassword, verifyPassword, hashToken, normaliseEmail } = require("../src/workforce/router");
const { base32Encode, totp, encryptSecret, hashRecoveryCode } = require("../src/workforce/mfa");
const crypto = require("node:crypto");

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
  for(const expected of ["GET /status","POST /bootstrap","POST /login","GET /mfa/status","POST /mfa/setup","POST /mfa/enable","GET /me","POST /change-password","GET /overview","GET /agents","GET /assignments","POST /assignments","POST /assignments/:id/reports","POST /assignments/:id/reviews","GET /audit"]) {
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

test("login returns an opaque token and stores only its hash",async()=>{
  const express=mockExpress();
  const passwordHash=await hashPassword("A-secure-login-password-2026!");
  let storedSession=null;
  const user={id:7,email:"team@example.com",display_name:"Team Member",role:"specialist",password_hash:passwordHash,mfa_enabled:false};
  const pool={async query(sql,params=[]) {
    if(sql.includes("SELECT id,email,display_name,role,password_hash,mfa_enabled"))return {rows:[user],rowCount:1};
    if(sql.includes("INSERT INTO workforce_sessions")){storedSession=params;return {rows:[],rowCount:1};}
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/login");
  const res=response();
  await route.handlers[0]({body:{email:"TEAM@example.com",password:"A-secure-login-password-2026!"}},res,error=>{throw error;});
  assert.equal(res.statusCode,200);
  assert.equal(res.body.user.role,"specialist");
  assert.ok(res.body.token);
  assert.equal(storedSession[0],hashToken(res.body.token));
  assert.notEqual(storedSession[0],res.body.token);
});

test("independent reviewers cannot review assignments they created",async()=>{
  const express=mockExpress();
  const pool={async query(sql) {
    if(sql.includes("FROM workforce_assignments a LEFT JOIN workforce_users u"))return {rows:[{
      id:12,created_by:3,assigned_user_id:8,status:"submitted"
    }],rowCount:1};
    throw new Error("Review should be blocked before writing: "+sql);
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/assignments/:id/reviews");
  const req={params:{id:"12"},body:{decision:"approved",notes:"Checked evidence."},workforceUser:{id:3,role:"reviewer"}};
  const res=response();
  let nextCalled=false;
  route.handlers[0](req,res,()=>{nextCalled=true;});
  assert.equal(nextCalled,true);
  await route.handlers[1](req,res,error=>{throw error;});
  assert.equal(res.statusCode,409);
  assert.equal(res.body.error,"independent_review_required");
});

test("workforce protected routes reject requests without a bearer session",()=>{
  const express=mockExpress();
  createWorkforceRouter({express,pool:{query:async()=>({rows:[],rowCount:0})},bootstrapToken:"unused"});
  const middleware=express.routes.find(item=>item.method==="USE").handlers[0];
  const res=response();
  let nextCalled=false;
  middleware({get:()=>""},res,()=>{nextCalled=true;});
  assert.equal(res.statusCode,401);
  assert.equal(res.body.error,"workforce_unauthorized");
  assert.equal(nextCalled,false);
});

test("password changes require the current password and reject a wrong current password",async()=>{
  const express=mockExpress();
  const stored=await hashPassword("A-secure-current-password-2026!");
  const pool={async query(sql) {
    if(sql.includes("SELECT password_hash FROM workforce_users"))return {rows:[{password_hash:stored}],rowCount:1};
    throw new Error("No writes should occur for a wrong current password");
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/change-password");
  const req={body:{currentPassword:"wrong-current-password",newPassword:"A-secure-new-password-2026!"},workforceUser:{id:9,role:"specialist"}};
  const res=response();
  await route.handlers[0](req,res,error=>{throw error;});
  assert.equal(res.statusCode,401);
  assert.equal(res.body.error,"current_password_incorrect");
});


test("persistent field report routes are registered",()=>{
  const express=mockExpress();
  createWorkforceRouter({express,pool:{},bootstrapToken:"unused"});
  const paths=express.routes.map(route=>route.method+" "+route.path);
  assert.ok(paths.includes("GET /field-reports"));
  assert.ok(paths.includes("POST /field-reports"));
  assert.ok(paths.includes("POST /field-reports/:id/reviews"));
});

test("field report submission requires explicit accuracy confirmation",async()=>{
  const express=mockExpress();
  let writes=0;
  createWorkforceRouter({express,pool:{query:async()=>{writes++;return {rows:[],rowCount:0};}},bootstrapToken:"unused"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/field-reports");
  const req={body:{
    category:"Event update",lga:"Ibadan North",ward:"Ward 1",
    description:"A sufficiently detailed observation for this validation test.",
    sourceUrl:"https://example.org/report",accuracyConfirmed:false
  },workforceUser:{id:4,displayName:"Field Specialist",role:"specialist"}};
  const res=response();
  await route.handlers[0](req,res,error=>{throw error;});
  assert.equal(res.statusCode,400);
  assert.equal(writes,0);
});

test("valid field reports are persisted and attributed to the signed-in user",async()=>{
  const express=mockExpress();
  const saved={
    id:22,category:"Event update",lga:"Ibadan North",ward:"Ward 1",
    description:"A sufficiently detailed observation with source context.",
    sourceUrl:"https://example.org/report",status:"submitted",createdAt:"2026-12-07T00:00:00.000Z"
  };
  const statements=[];
  const pool={async query(sql,params=[]){
    statements.push(sql);
    if(sql.includes("INSERT INTO workforce_field_reports"))return {rows:[saved],rowCount:1};
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused"});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/field-reports");
  const req={body:{
    category:"Event update",lga:"Ibadan North",ward:"Ward 1",
    description:"A sufficiently detailed observation with source context.",
    sourceUrl:"https://example.org/report",accuracyConfirmed:true
  },workforceUser:{id:4,displayName:"Field Specialist",role:"specialist"}};
  const res=response();
  await route.handlers[0](req,res,error=>{throw error;});
  assert.equal(res.statusCode,201);
  assert.equal(res.body.item.id,22);
  assert.equal(res.body.item.submittedBy,"Field Specialist");
  assert.equal(statements.some(sql=>sql.includes("INSERT INTO workforce_field_reports")),true);
  assert.equal(statements.some(sql=>sql.includes("INSERT INTO workforce_audit_events")),true);
});


test("un-enrolled workforce sessions can only access MFA setup and logout",async()=>{
  const express=mockExpress();
  const token="un-enrolled-session";
  const row={token_hash:hashToken(token),user_id:4,email:"owner@example.com",display_name:"Owner",role:"owner",mfa_enabled:false};
  const pool={async query(sql){
    if(sql.includes("SELECT s.token_hash"))return {rows:[row],rowCount:1};
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused"});
  const middleware=express.routes.find(item=>item.method==="USE").handlers[0];
  const blocked=response();
  middleware({get:()=>"Bearer "+token,path:"/overview"},blocked,()=>{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(blocked.statusCode,403);
  assert.equal(blocked.body.error,"mfa_enrollment_required");
  const allowed=response();
  let nextCalled=false;
  middleware({get:()=>"Bearer "+token,path:"/mfa/setup"},allowed,()=>{nextCalled=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nextCalled,true);
  assert.equal(allowed.statusCode,200);
});

test("MFA setup issues an encrypted pending secret and enable returns one-time recovery codes",async()=>{
  const express=mockExpress();
  const key=crypto.randomBytes(32);
  let pendingEncrypted=null,enabled=false,storedRecoveryHashes=[];
  const pool={async query(sql,params=[]){
    if(sql.includes("SELECT mfa_enabled FROM workforce_users"))return {rows:[{mfa_enabled:enabled}],rowCount:1};
    if(sql.includes("UPDATE workforce_users SET mfa_pending_secret_encrypted=")){pendingEncrypted=params[1];return {rows:[],rowCount:1};}
    if(sql.includes("SELECT mfa_pending_secret_encrypted"))return {rows:[{mfa_pending_secret_encrypted:pendingEncrypted,mfa_pending_expires_at:new Date(Date.now()+60000).toISOString(),mfa_enabled:enabled}],rowCount:1};
    if(sql.includes("UPDATE workforce_users SET mfa_enabled=TRUE")){enabled=true;storedRecoveryHashes=params[1];return {rows:[],rowCount:1};}
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused",mfaEncryptionKey:key});
  const setup=express.routes.find(item=>item.method==="POST"&&item.path==="/mfa/setup");
  const setupRes=response();
  await setup.handlers[0]({workforceUser:{id:5,email:"owner@example.com"}},setupRes,error=>{throw error;});
  assert.equal(setupRes.statusCode,200);
  assert.ok(setupRes.body.secret);
  assert.ok(setupRes.body.otpauthUri.includes("otpauth://totp/"));
  assert.notEqual(pendingEncrypted,setupRes.body.secret);
  const enable=express.routes.find(item=>item.method==="POST"&&item.path==="/mfa/enable");
  const enableRes=response();
  await enable.handlers[0]({workforceUser:{id:5,email:"owner@example.com"},body:{code:totp(setupRes.body.secret,Date.now())}},enableRes,error=>{throw error;});
  assert.equal(enableRes.statusCode,200);
  assert.equal(enabled,true);
  assert.equal(enableRes.body.recoveryCodes.length,10);
  assert.equal(storedRecoveryHashes.length,10);
  assert.equal(storedRecoveryHashes[0],hashRecoveryCode(enableRes.body.recoveryCodes[0]));
});

test("login requires a valid authenticator code for MFA-enabled users",async()=>{
  const express=mockExpress();
  const key=crypto.randomBytes(32);
  const passwordHash=await hashPassword("A-secure-mfa-login-password-2026!");
  const secret=base32Encode(crypto.randomBytes(20));
  const user={id:17,email:"mfa@example.com",display_name:"MFA Owner",role:"owner",password_hash:passwordHash,
    mfa_enabled:true,mfa_secret_encrypted:encryptSecret(secret,key),mfa_recovery_code_hashes:[]};
  let sessionInsert=null;
  const pool={async query(sql,params=[]){
    if(sql.includes("SELECT id,email,display_name,role,password_hash,mfa_enabled"))return {rows:[user],rowCount:1};
    if(sql.includes("INSERT INTO workforce_sessions")){sessionInsert=params;return {rows:[],rowCount:1};}
    return {rows:[],rowCount:1};
  }};
  createWorkforceRouter({express,pool,bootstrapToken:"unused",mfaEncryptionKey:key});
  const route=express.routes.find(item=>item.method==="POST"&&item.path==="/login");
  const missing=response();
  await route.handlers[0]({body:{email:user.email,password:"A-secure-mfa-login-password-2026!"}},missing,error=>{throw error;});
  assert.equal(missing.statusCode,401);
  assert.equal(missing.body.error,"mfa_code_required");
  const valid=response();
  await route.handlers[0]({body:{email:user.email,password:"A-secure-mfa-login-password-2026!",mfaCode:totp(secret,Date.now())}},valid,error=>{throw error;});
  assert.equal(valid.statusCode,200);
  assert.equal(valid.body.user.mfaEnabled,true);
  assert.ok(sessionInsert);
});
