"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);
const { base32Encode, verifyTotp, encryptSecret, decryptSecret, hashRecoveryCode, generateRecoveryCodes } = require("./mfa");
const SESSION_HOURS = 8;
const PASSWORD_MIN = 12;
const ROLES = new Set(["owner","admin","director","specialist","reviewer","viewer"]);
const STATUSES = new Set(["queued","in_progress","blocked","submitted","changes_requested","approved","rejected","cancelled"]);

function normaliseEmail(value) { return String(value || "").trim().toLowerCase().slice(0,254); }
function safeEqual(a,b) {
  const left=Buffer.from(String(a||""));
  const right=Buffer.from(String(b||""));
  return left.length===right.length && left.length>0 && crypto.timingSafeEqual(left,right);
}
async function hashPassword(password) {
  const salt=crypto.randomBytes(16);
  const key=await scrypt(String(password),salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});
  return "scrypt$16384$8$1$"+salt.toString("base64url")+"$"+Buffer.from(key).toString("base64url");
}
async function verifyPassword(password,encoded) {
  try {
    const [scheme,n,r,p,saltText,keyText]=String(encoded||"").split("$");
    if(scheme!=="scrypt"||Number(n)!==16384||Number(r)!==8||Number(p)!==1)return false;
    const expected=Buffer.from(keyText,"base64url");
    const actual=await scrypt(String(password),Buffer.from(saltText,"base64url"),expected.length,{N:16384,r:8,p:1,maxmem:64*1024*1024});
    return expected.length===actual.length&&crypto.timingSafeEqual(expected,actual);
  } catch { return false; }
}
function hashToken(token) { return crypto.createHash("sha256").update(String(token)).digest("hex"); }
function publicUser(row) { return {id:Number(row.id),email:row.email,displayName:row.display_name,role:row.role,mfaEnabled:Boolean(row.mfa_enabled)}; }
function validatePassword(value) { return typeof value==="string"&&value.length>=PASSWORD_MIN&&value.length<=200; }
function validEvidence(value) {
  if(!Array.isArray(value)||value.length>20)return false;
  return value.every(item=>typeof item==="string"&&item.length<=2048&&/^https?:\/\//i.test(item));
}

function createWorkforceRouter({express,pool,bootstrapToken,mfaEncryptionKey=process.env.WORKFORCE_MFA_ENCRYPTION_KEY}) {
  const router=express.Router();
  const mfaKey=Buffer.isBuffer(mfaEncryptionKey)?mfaEncryptionKey:Buffer.from(String(mfaEncryptionKey||""),"base64");
  const validMfaKey=mfaKey.length===32?mfaKey:null;
  async function audit(actor,action,type,id,details={}) {
    await pool.query("INSERT INTO workforce_audit_events(actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5::jsonb)",
      [actor||null,action,type,id==null?null:String(id),JSON.stringify(details)]);
  }
  async function issueSession(user,res) {
    const token=crypto.randomBytes(32).toString("base64url");
    const expiresAt=new Date(Date.now()+SESSION_HOURS*60*60*1000);
    await pool.query("INSERT INTO workforce_sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",[hashToken(token),user.id,expiresAt.toISOString()]);
    res.set("Cache-Control","no-store");
    return res.json({token,expiresAt:expiresAt.toISOString(),user:publicUser(user)});
  }
  function authRequired(req,res,next) {
    const token=(req.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();
    if(!token||token.length>256)return res.status(401).json({error:"workforce_unauthorized"});
    pool.query(`SELECT s.token_hash,s.user_id,s.expires_at,u.email,u.display_name,u.role,u.is_active,u.mfa_enabled
      FROM workforce_sessions s JOIN workforce_users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.is_active=TRUE`,[hashToken(token)])
      .then(result=>{
        if(!result.rowCount)return res.status(401).json({error:"workforce_session_expired"});
        const row=result.rows[0];
        req.workforceUser={id:Number(row.user_id),email:row.email,displayName:row.display_name,role:row.role,mfaEnabled:Boolean(row.mfa_enabled)};
        req.workforceTokenHash=row.token_hash;
        const mfaSetupAllowed=["/mfa/status","/mfa/setup","/mfa/enable","/logout"].some(path=>String(req.path||"").endsWith(path));
        if(!row.mfa_enabled&&!mfaSetupAllowed)return res.status(403).json({error:"mfa_enrollment_required"});
        void pool.query("UPDATE workforce_sessions SET last_seen_at=NOW() WHERE token_hash=$1",[row.token_hash]).catch(()=>{});
        next();
      }).catch(next);
  }
  const allow=(...roles)=>(req,res,next)=>roles.includes(req.workforceUser.role)?next():res.status(403).json({error:"workforce_forbidden"});
  async function getAssignment(id) {
    const result=await pool.query(`SELECT a.*,u.display_name AS assignee_name,u.email AS assignee_email,
      g.name AS agent_name,g.title AS agent_title,c.display_name AS creator_name,
      (SELECT row_to_json(r) FROM (SELECT id,summary,outcome,evidence,commit_sha,test_results,created_at FROM workforce_reports WHERE assignment_id=a.id ORDER BY created_at DESC LIMIT 1) r) AS latest_report
      FROM workforce_assignments a LEFT JOIN workforce_users u ON u.id=a.assigned_user_id
      LEFT JOIN workforce_agents g ON g.id=a.assigned_agent_id
      LEFT JOIN workforce_users c ON c.id=a.created_by WHERE a.id=$1`,[id]);
    return result.rows[0]||null;
  }

  router.get("/status",async(req,res,next)=>{
    try {
      const result=await pool.query("SELECT EXISTS(SELECT 1 FROM workforce_users WHERE is_active=TRUE) AS initialized");
      res.set("Cache-Control","no-store");
      res.json({initialized:Boolean(result.rows[0]?.initialized),loginEnabled:Boolean(result.rows[0]?.initialized),bootstrapEnabled:!result.rows[0]?.initialized&&Boolean(bootstrapToken)});
    } catch(error){next(error);}
  });

  router.post("/bootstrap",async(req,res,next)=>{
    const supplied=(req.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();
    if(!bootstrapToken||!safeEqual(supplied,bootstrapToken))return res.status(401).json({error:"bootstrap_unauthorized"});
    const email=normaliseEmail(req.body?.email),displayName=String(req.body?.displayName||"").trim().slice(0,120),password=req.body?.password;
    if(!email.includes("@")||!displayName||!validatePassword(password))return res.status(400).json({error:"valid_email_name_and_12_character_password_required"});
    let client;
    try {
      client=await pool.connect();
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(73024119)");
      const existing=await client.query("SELECT id FROM workforce_users LIMIT 1");
      if(existing.rowCount){await client.query("ROLLBACK");return res.status(409).json({error:"workforce_already_initialised"});}
      const passwordHash=await hashPassword(password);
      const created=await client.query("INSERT INTO workforce_users(email,display_name,role,password_hash) VALUES($1,$2,'owner',$3) RETURNING id,email,display_name,role",
        [email,displayName,passwordHash]);
      await client.query("INSERT INTO workforce_audit_events(actor_user_id,action,entity_type,entity_id,details) VALUES($1,'bootstrap_owner_created','user',$1,$2::jsonb)",
        [created.rows[0].id,JSON.stringify({role:"owner"})]);
      await client.query("COMMIT");
      await issueSession(created.rows[0],res);
    } catch(error){if(client)await client.query("ROLLBACK").catch(()=>{});next(error);}
    finally{client?.release();}
  });

  router.post("/login",async(req,res,next)=>{
    const email=normaliseEmail(req.body?.email),password=req.body?.password;
    if(!email||typeof password!=="string"||password.length>200)return res.status(400).json({error:"email_and_password_required"});
    try {
      const result=await pool.query("SELECT id,email,display_name,role,password_hash,mfa_enabled,mfa_secret_encrypted,mfa_recovery_code_hashes FROM workforce_users WHERE email=$1 AND is_active=TRUE LIMIT 1",[email]);
      const user=result.rows[0];
      if(!user||!await verifyPassword(password,user.password_hash))return res.status(401).json({error:"invalid_credentials"});
      if(user.mfa_enabled){
        const supplied=String(req.body?.mfaCode||"").trim();
        if(!supplied)return res.status(401).json({error:"mfa_code_required"});
        if(!validMfaKey||!user.mfa_secret_encrypted)return res.status(503).json({error:"mfa_verification_unavailable"});
        let valid=false;
        try{valid=verifyTotp(decryptSecret(user.mfa_secret_encrypted,validMfaKey),supplied);}
        catch{return res.status(503).json({error:"mfa_verification_unavailable"});}
        if(!valid){
          const recoveryHash=hashRecoveryCode(supplied);
          const recoveryHashes=Array.isArray(user.mfa_recovery_code_hashes)?user.mfa_recovery_code_hashes:[];
          if(!recoveryHashes.includes(recoveryHash))return res.status(401).json({error:"mfa_invalid_code"});
          await pool.query("UPDATE workforce_users SET mfa_recovery_code_hashes=array_remove(mfa_recovery_code_hashes,$2),updated_at=NOW() WHERE id=$1",[user.id,recoveryHash]);
          await audit(user.id,"mfa_recovery_code_used","user",user.id,{remainingRecoveryCodes:recoveryHashes.length-1});
        }
      }
      await pool.query("UPDATE workforce_users SET last_login_at=NOW(),updated_at=NOW() WHERE id=$1",[user.id]);
      await audit(user.id,"login","session",null,{mfaEnabled:Boolean(user.mfa_enabled)});
      await issueSession(user,res);
    } catch(error){next(error);}
  });

  router.use(authRequired);
  router.get("/mfa/status",async(req,res,next)=>{
    try{
      const result=await pool.query("SELECT mfa_enabled,cardinality(mfa_recovery_code_hashes) AS recovery_count FROM workforce_users WHERE id=$1",[req.workforceUser.id]);
      res.set("Cache-Control","no-store").json({enabled:Boolean(result.rows[0]?.mfa_enabled),recoveryCodesRemaining:Number(result.rows[0]?.recovery_count||0)});
    }catch(error){next(error);}
  });
  router.post("/mfa/setup",async(req,res,next)=>{
    if(!validMfaKey)return res.status(503).json({error:"mfa_encryption_key_missing"});
    try{
      const current=await pool.query("SELECT mfa_enabled FROM workforce_users WHERE id=$1 AND is_active=TRUE",[req.workforceUser.id]);
      if(!current.rowCount)return res.status(404).json({error:"workforce_user_not_found"});
      if(current.rows[0].mfa_enabled)return res.status(409).json({error:"mfa_already_enabled"});
      const secret=base32Encode(crypto.randomBytes(20));
      const encrypted=encryptSecret(secret,validMfaKey);
      await pool.query("UPDATE workforce_users SET mfa_pending_secret_encrypted=$2,mfa_pending_expires_at=NOW()+INTERVAL '15 minutes',updated_at=NOW() WHERE id=$1",[req.workforceUser.id,encrypted]);
      await audit(req.workforceUser.id,"mfa_enrollment_started","user",req.workforceUser.id,{expiresInMinutes:15});
      const label=encodeURIComponent("CampTech Oyo:"+req.workforceUser.email);
      const issuer=encodeURIComponent("CampTech Oyo");
      const otpauthUri="otpauth://totp/"+label+"?secret="+secret+"&issuer="+issuer+"&algorithm=SHA1&digits=6&period=30";
      res.set("Cache-Control","no-store").json({secret,otpauthUri,expiresInMinutes:15});
    }catch(error){next(error);}
  });
  router.post("/mfa/enable",async(req,res,next)=>{
    if(!validMfaKey)return res.status(503).json({error:"mfa_encryption_key_missing"});
    const code=String(req.body?.code||"").trim();
    if(!/^\\d{6}$/.test(code))return res.status(400).json({error:"six_digit_authenticator_code_required"});
    try{
      const result=await pool.query("SELECT mfa_pending_secret_encrypted,mfa_pending_expires_at,mfa_enabled FROM workforce_users WHERE id=$1 AND is_active=TRUE",[req.workforceUser.id]);
      const row=result.rows[0];
      if(!row)return res.status(404).json({error:"workforce_user_not_found"});
      if(row.mfa_enabled)return res.status(409).json({error:"mfa_already_enabled"});
      if(!row.mfa_pending_secret_encrypted||!row.mfa_pending_expires_at||new Date(row.mfa_pending_expires_at).getTime()<=Date.now()){
        await pool.query("UPDATE workforce_users SET mfa_pending_secret_encrypted=NULL,mfa_pending_expires_at=NULL WHERE id=$1",[req.workforceUser.id]);
        return res.status(410).json({error:"mfa_setup_expired_restart_setup"});
      }
      const secret=decryptSecret(row.mfa_pending_secret_encrypted,validMfaKey);
      if(!verifyTotp(secret,code))return res.status(401).json({error:"mfa_invalid_code"});
      const recoveryCodes=generateRecoveryCodes(10);
      const recoveryHashes=recoveryCodes.map(hashRecoveryCode);
      await pool.query("UPDATE workforce_users SET mfa_enabled=TRUE,mfa_secret_encrypted=mfa_pending_secret_encrypted,mfa_pending_secret_encrypted=NULL,mfa_pending_expires_at=NULL,mfa_recovery_code_hashes=$2::text[],mfa_enabled_at=NOW(),updated_at=NOW() WHERE id=$1",[req.workforceUser.id,recoveryHashes]);
      await audit(req.workforceUser.id,"mfa_enabled","user",req.workforceUser.id,{recoveryCodesIssued:recoveryCodes.length});
      res.set("Cache-Control","no-store").json({enabled:true,recoveryCodes});
    }catch(error){next(error);}
  });
  router.get("/me",(req,res)=>res.json({user:req.workforceUser}));
  router.post("/change-password",async(req,res,next)=>{
    const currentPassword=req.body?.currentPassword,newPassword=req.body?.newPassword;
    if(typeof currentPassword!=="string"||!validatePassword(newPassword))return res.status(400).json({error:"current_password_and_12_character_new_password_required"});
    if(currentPassword===newPassword)return res.status(400).json({error:"new_password_must_be_different"});
    try {
      const result=await pool.query("SELECT password_hash FROM workforce_users WHERE id=$1 AND is_active=TRUE",[req.workforceUser.id]);
      if(!result.rowCount||!await verifyPassword(currentPassword,result.rows[0].password_hash))return res.status(401).json({error:"current_password_incorrect"});
      const passwordHash=await hashPassword(newPassword);
      await pool.query("UPDATE workforce_users SET password_hash=$2,updated_at=NOW() WHERE id=$1",[req.workforceUser.id,passwordHash]);
      await pool.query("DELETE FROM workforce_sessions WHERE user_id=$1 AND token_hash<>$2",[req.workforceUser.id,req.workforceTokenHash]);
      await audit(req.workforceUser.id,"password_changed","user",req.workforceUser.id,{otherSessionsRevoked:true});
      res.set("Cache-Control","no-store").json({changed:true,otherSessionsRevoked:true});
    } catch(error){next(error);}
  });

  router.post("/logout",async(req,res,next)=>{
    try {await pool.query("DELETE FROM workforce_sessions WHERE token_hash=$1",[req.workforceTokenHash]);await audit(req.workforceUser.id,"logout","session",null,{});res.set("Cache-Control","no-store");res.json({loggedOut:true});}
    catch(error){next(error);}
  });

  router.get("/overview",async(req,res,next)=>{
    try {
      const [assignments,agents,users,reviews]=await Promise.all([
        pool.query("SELECT status,COUNT(*)::int AS count FROM workforce_assignments WHERE project_key='camptech' GROUP BY status"),
        pool.query("SELECT COUNT(*)::int AS total FROM workforce_agents WHERE is_active=TRUE"),
        pool.query("SELECT COUNT(*)::int AS total FROM workforce_users WHERE is_active=TRUE"),
        pool.query("SELECT COUNT(*)::int AS total FROM workforce_assignments WHERE status='submitted'")
      ]);
      const byStatus=Object.fromEntries(assignments.rows.map(row=>[row.status,Number(row.count)]));
      res.set("Cache-Control","no-store");
      res.json({project:"CampTech",assignments:byStatus,totalAssignments:Object.values(byStatus).reduce((a,b)=>a+b,0),
        activeAgents:Number(agents.rows[0]?.total||0),activeUsers:Number(users.rows[0]?.total||0),awaitingReview:Number(reviews.rows[0]?.total||0)});
    } catch(error){next(error);}
  });

  router.get("/agents",async(req,res,next)=>{
    try {const result=await pool.query("SELECT id,name,title,specialty,capabilities,seniority_standard AS \"seniorityStandard\" FROM workforce_agents WHERE is_active=TRUE ORDER BY name");res.json({items:result.rows});}
    catch(error){next(error);}
  });

  router.get("/assignments",async(req,res,next)=>{
    try {
      const result=await pool.query(`SELECT a.*,u.display_name AS assignee_name,g.name AS agent_name,c.display_name AS creator_name,
        (SELECT row_to_json(r) FROM (SELECT id,summary,outcome,evidence,commit_sha,test_results,created_at FROM workforce_reports WHERE assignment_id=a.id ORDER BY created_at DESC LIMIT 1) r) AS latest_report
        FROM workforce_assignments a LEFT JOIN workforce_users u ON u.id=a.assigned_user_id
        LEFT JOIN workforce_agents g ON g.id=a.assigned_agent_id LEFT JOIN workforce_users c ON c.id=a.created_by
        WHERE a.project_key='camptech' ORDER BY CASE a.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,a.updated_at DESC LIMIT 100`);
      res.set("Cache-Control","no-store");res.json({items:result.rows});
    } catch(error){next(error);}
  });

  router.post("/assignments",allow("owner","admin","director"),async(req,res,next)=>{
    const title=String(req.body?.title||"").trim().slice(0,180);
    const description=String(req.body?.description||"").trim().slice(0,5000);
    const criteria=Array.isArray(req.body?.acceptanceCriteria)?req.body.acceptanceCriteria.filter(x=>typeof x==="string").slice(0,12).map(x=>x.slice(0,500)):[];
    const priority=String(req.body?.priority||"normal");
    const agentId=String(req.body?.assignedAgentId||"").trim()||null;
    const userId=req.body?.assignedUserId?Number(req.body.assignedUserId):null;
    if(!title||!description||!criteria.length||!["low","normal","high","critical"].includes(priority)||(!agentId&&!userId))return res.status(400).json({error:"title_description_acceptance_criteria_priority_and_assignee_required"});
    if(userId!==null&&!Number.isInteger(userId))return res.status(400).json({error:"invalid_assigned_user"});
    try {
      if(agentId) {
        const agent=await pool.query("SELECT id FROM workforce_agents WHERE id=$1 AND is_active=TRUE",[agentId]);
        if(!agent.rowCount)return res.status(400).json({error:"assigned_agent_not_found"});
      }
      if(userId!==null) {
        const user=await pool.query("SELECT id FROM workforce_users WHERE id=$1 AND is_active=TRUE",[userId]);
        if(!user.rowCount)return res.status(400).json({error:"assigned_user_not_found"});
      }
      const created=await pool.query(`INSERT INTO workforce_assignments(project_key,title,description,acceptance_criteria,priority,assigned_user_id,assigned_agent_id,created_by)
        VALUES('camptech',$1,$2,$3::jsonb,$4,$5,$6,$7) RETURNING id`,
        [title,description,JSON.stringify(criteria),priority,userId,agentId,req.workforceUser.id]);
      await audit(req.workforceUser.id,"assignment_created","assignment",created.rows[0].id,{assignedAgentId:agentId,assignedUserId:userId,priority});
      res.status(201).json({item:await getAssignment(created.rows[0].id)});
    } catch(error){next(error);}
  });

  router.patch("/assignments/:id",async(req,res,next)=>{
    const id=Number(req.params.id),status=String(req.body?.status||"");
    if(!Number.isInteger(id)||id<1||!["queued","in_progress","blocked","cancelled"].includes(status))return res.status(400).json({error:"invalid_assignment_update"});
    try {
      const current=await getAssignment(id);
      if(!current)return res.status(404).json({error:"assignment_not_found"});
      const privileged=["owner","admin","director"].includes(req.workforceUser.role);
      if(!privileged&&Number(current.assigned_user_id)!==req.workforceUser.id)return res.status(403).json({error:"assignment_not_assigned_to_user"});
      if(!privileged&&!["in_progress","blocked"].includes(status))return res.status(403).json({error:"status_change_not_permitted"});
      await pool.query("UPDATE workforce_assignments SET status=$2,updated_at=NOW() WHERE id=$1",[id,status]);
      await audit(req.workforceUser.id,"assignment_status_changed","assignment",id,{from:current.status,to:status});
      res.json({item:await getAssignment(id)});
    } catch(error){next(error);}
  });

  router.post("/assignments/:id/reports",async(req,res,next)=>{
    const id=Number(req.params.id),summary=String(req.body?.summary||"").trim().slice(0,4000),outcome=String(req.body?.outcome||"").trim().slice(0,12000);
    const evidence=req.body?.evidence||[],commitSha=req.body?.commitSha?String(req.body.commitSha):null,testResults=req.body?.testResults&&typeof req.body.testResults==="object"?req.body.testResults:{};
    if(!Number.isInteger(id)||id<1||!summary||!outcome||!validEvidence(evidence)||(commitSha&&!/^[a-f0-9]{40}$/i.test(commitSha)))return res.status(400).json({error:"valid_summary_outcome_evidence_and_commit_sha_required"});
    try {
      const assignment=await getAssignment(id);
      if(!assignment)return res.status(404).json({error:"assignment_not_found"});
      const privileged=["owner","admin","director"].includes(req.workforceUser.role);
      if(!privileged&&Number(assignment.assigned_user_id)!==req.workforceUser.id)return res.status(403).json({error:"assignment_not_assigned_to_user"});
      const report=await pool.query("INSERT INTO workforce_reports(assignment_id,submitted_by,summary,outcome,evidence,commit_sha,test_results) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb) RETURNING id",
        [id,req.workforceUser.id,summary,outcome,JSON.stringify(evidence),commitSha,JSON.stringify(testResults)]);
      await pool.query("UPDATE workforce_assignments SET status='submitted',updated_at=NOW() WHERE id=$1",[id]);
      await audit(req.workforceUser.id,"assignment_report_submitted","report",report.rows[0].id,{assignmentId:id,evidenceCount:evidence.length,commitSha});
      res.status(201).json({reportId:report.rows[0].id,status:"submitted"});
    } catch(error){next(error);}
  });

  router.post("/assignments/:id/reviews",allow("owner","admin","reviewer"),async(req,res,next)=>{
    const id=Number(req.params.id),decision=String(req.body?.decision||""),notes=String(req.body?.notes||"").trim().slice(0,5000);
    if(!Number.isInteger(id)||id<1||!["approved","changes_requested","rejected"].includes(decision)||!notes)return res.status(400).json({error:"valid_decision_and_review_notes_required"});
    try {
      const assignment=await getAssignment(id);
      if(!assignment)return res.status(404).json({error:"assignment_not_found"});
      if(Number(assignment.created_by)===req.workforceUser.id||Number(assignment.assigned_user_id)===req.workforceUser.id)return res.status(409).json({error:"independent_review_required"});
      if(assignment.status!=="submitted")return res.status(409).json({error:"assignment_not_submitted"});
      await pool.query("INSERT INTO workforce_reviews(assignment_id,reviewer_id,decision,notes) VALUES($1,$2,$3,$4)",[id,req.workforceUser.id,decision,notes]);
      await pool.query("UPDATE workforce_assignments SET status=$2,updated_at=NOW() WHERE id=$1",[id,decision]);
      await audit(req.workforceUser.id,"assignment_reviewed","assignment",id,{decision});
      res.json({reviewed:true,status:decision});
    } catch(error){next(error);}
  });

  router.get("/reports",allow("owner","admin","director","reviewer"),async(req,res,next)=>{
    try {const result=await pool.query(`SELECT r.id,r.assignment_id AS "assignmentId",r.summary,r.outcome,r.evidence,r.commit_sha AS "commitSha",r.test_results AS "testResults",r.created_at AS "createdAt",u.display_name AS "submittedBy",a.title AS "assignmentTitle"
      FROM workforce_reports r JOIN workforce_users u ON u.id=r.submitted_by JOIN workforce_assignments a ON a.id=r.assignment_id
      WHERE a.project_key='camptech' ORDER BY r.created_at DESC LIMIT 100`);res.json({items:result.rows});}
    catch(error){next(error);}
  });

  router.get("/users",allow("owner","admin","director"),async(req,res,next)=>{
    try {const result=await pool.query("SELECT id,email,display_name AS \"displayName\",role,is_active AS \"isActive\",created_at AS \"createdAt\",last_login_at AS \"lastLoginAt\" FROM workforce_users ORDER BY created_at");res.json({items:result.rows});}
    catch(error){next(error);}
  });

  router.post("/users",allow("owner","admin"),async(req,res,next)=>{
    const email=normaliseEmail(req.body?.email),displayName=String(req.body?.displayName||"").trim().slice(0,120),role=String(req.body?.role||"specialist");
    if(!email.includes("@")||!displayName||!ROLES.has(role)||role==="owner"||(role==="admin"&&req.workforceUser.role!=="owner"))return res.status(400).json({error:"invalid_user_details_or_role"});
    const temporaryPassword=crypto.randomBytes(24).toString("base64url");
    try {
      const passwordHash=await hashPassword(temporaryPassword);
      const created=await pool.query("INSERT INTO workforce_users(email,display_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id,email,display_name,role",
        [email,displayName,role,passwordHash]);
      await audit(req.workforceUser.id,"workforce_user_created","user",created.rows[0].id,{role});
      res.status(201).set("Cache-Control","no-store").json({user:publicUser(created.rows[0]),temporaryPassword,showOnce:true});
    } catch(error){if(error.code==="23505")return res.status(409).json({error:"email_already_exists"});next(error);}
  });

  router.post("/users/:id/reset-password",allow("owner","admin"),async(req,res,next)=>{
    const id=Number(req.params.id);if(!Number.isInteger(id)||id<1)return res.status(400).json({error:"invalid_user_id"});
    try {
      const target=await pool.query("SELECT id,role FROM workforce_users WHERE id=$1",[id]);
      if(!target.rowCount)return res.status(404).json({error:"user_not_found"});
      if(target.rows[0].role==="owner"&&req.workforceUser.role!=="owner")return res.status(403).json({error:"only_owner_can_reset_owner_password"});
      const temporaryPassword=crypto.randomBytes(24).toString("base64url"),passwordHash=await hashPassword(temporaryPassword);
      await pool.query("UPDATE workforce_users SET password_hash=$2,updated_at=NOW() WHERE id=$1",[id,passwordHash]);
      await pool.query("DELETE FROM workforce_sessions WHERE user_id=$1",[id]);
      await audit(req.workforceUser.id,"workforce_password_reset","user",id,{});
      res.set("Cache-Control","no-store").json({temporaryPassword,showOnce:true});
    } catch(error){next(error);}
  });

  router.get("/audit",allow("owner","admin","reviewer"),async(req,res,next)=>{
    try {const result=await pool.query(`SELECT e.id,e.action,e.entity_type AS "entityType",e.entity_id AS "entityId",e.details,e.created_at AS "createdAt",u.display_name AS "actor"
      FROM workforce_audit_events e LEFT JOIN workforce_users u ON u.id=e.actor_user_id ORDER BY e.created_at DESC LIMIT 200`);res.json({items:result.rows});}
    catch(error){next(error);}
  });

  const fieldReportCategories = new Set([
    "Event update",
    "Infrastructure or service issue",
    "Public information correction",
    "Safety observation",
    "Other observation"
  ]);

  router.get("/field-reports",async(req,res,next)=>{
    try {
      const canSeeAll=["owner","admin","director","reviewer"].includes(req.workforceUser.role);
      const result=await pool.query(`SELECT f.id,f.category,f.lga,f.ward,f.description,f.source_url AS "sourceUrl",
        f.status,f.review_note AS "reviewNote",f.reviewed_at AS "reviewedAt",f.created_at AS "createdAt",
        f.submitted_by AS "submittedById",u.display_name AS "submittedBy",
        f.reviewed_by AS "reviewedById",reviewer.display_name AS "reviewedBy"
        FROM workforce_field_reports f
        JOIN workforce_users u ON u.id=f.submitted_by
        LEFT JOIN workforce_users reviewer ON reviewer.id=f.reviewed_by
        WHERE ($1::boolean=TRUE OR f.submitted_by=$2)
        ORDER BY f.created_at DESC LIMIT 200`,[canSeeAll,req.workforceUser.id]);
      res.set("Cache-Control","no-store");
      res.json({items:result.rows});
    } catch(error){next(error);}
  });

  router.post("/field-reports",async(req,res,next)=>{
    if(req.workforceUser.role==="viewer")return res.status(403).json({error:"field_report_submission_not_permitted"});
    const category=String(req.body?.category||"").trim();
    const lga=String(req.body?.lga||"").trim().slice(0,100);
    const ward=String(req.body?.ward||"").trim().slice(0,100);
    const description=String(req.body?.description||"").trim().slice(0,3000);
    const sourceUrl=String(req.body?.sourceUrl||"").trim().slice(0,2048)||null;
    const accuracyConfirmed=req.body?.accuracyConfirmed===true;
    let validSource=true;
    if(sourceUrl){
      try{const parsed=new URL(sourceUrl);validSource=["http:","https:"].includes(parsed.protocol);}
      catch{validSource=false;}
    }
    if(!fieldReportCategories.has(category)||lga.length<2||description.length<20||!accuracyConfirmed||!validSource){
      return res.status(400).json({error:"valid_category_lga_description_accuracy_confirmation_and_optional_http_source_required"});
    }
    try {
      const result=await pool.query(`INSERT INTO workforce_field_reports
        (category,lga,ward,description,source_url,accuracy_confirmed,submitted_by)
        VALUES($1,$2,$3,$4,$5,TRUE,$6)
        RETURNING id,category,lga,ward,description,source_url AS "sourceUrl",status,created_at AS "createdAt"`,
        [category,lga,ward,description,sourceUrl,req.workforceUser.id]);
      await audit(req.workforceUser.id,"field_report_submitted","field_report",result.rows[0].id,{category,lga,hasSource:Boolean(sourceUrl)});
      res.status(201).set("Cache-Control","no-store").json({item:{...result.rows[0],submittedBy:req.workforceUser.displayName}});
    } catch(error){next(error);}
  });

  router.post("/field-reports/:id/reviews",allow("owner","admin","reviewer"),async(req,res,next)=>{
    const id=Number(req.params.id);
    const decision=String(req.body?.decision||"");
    const notes=String(req.body?.notes||"").trim().slice(0,5000);
    if(!Number.isInteger(id)||id<1||!["verified","changes_requested","rejected"].includes(decision)||notes.length<5){
      return res.status(400).json({error:"valid_field_report_decision_and_review_notes_required"});
    }
    let client;
    try{
      client=await pool.connect();
      await client.query("BEGIN");
      const found=await client.query("SELECT id,submitted_by,status FROM workforce_field_reports WHERE id=$1 FOR UPDATE",[id]);
      if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"field_report_not_found"});}
      const report=found.rows[0];
      if(Number(report.submitted_by)===req.workforceUser.id){await client.query("ROLLBACK");return res.status(409).json({error:"independent_field_report_review_required"});}
      if(report.status!=="submitted"){await client.query("ROLLBACK");return res.status(409).json({error:"field_report_already_reviewed"});}
      await client.query("UPDATE workforce_field_reports SET status=$2,reviewed_by=$3,review_note=$4,reviewed_at=NOW(),updated_at=NOW() WHERE id=$1",
        [id,decision,req.workforceUser.id,notes]);
      await client.query("INSERT INTO workforce_audit_events(actor_user_id,action,entity_type,entity_id,details) VALUES($1,'field_report_reviewed','field_report',$2,$3::jsonb)",
        [req.workforceUser.id,String(id),JSON.stringify({decision})]);
      await client.query("COMMIT");
      res.set("Cache-Control","no-store").json({reviewed:true,status:decision});
    }catch(error){
      if(client)await client.query("ROLLBACK").catch(()=>{});
      next(error);
    }finally{client?.release();}
  });

  return router;
}

module.exports={createWorkforceRouter,hashPassword,verifyPassword,hashToken,normaliseEmail};
