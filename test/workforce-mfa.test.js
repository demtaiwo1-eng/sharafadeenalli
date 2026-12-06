const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  base32Encode,base32Decode,totp,verifyTotp,encryptSecret,decryptSecret,
  hashRecoveryCode,generateRecoveryCodes
}=require("../src/workforce/mfa");

test("base32 encoding round-trips TOTP key bytes",()=>{
  const original=Buffer.from("CampTech Oyo MFA secret");
  assert.deepEqual(base32Decode(base32Encode(original)),original);
});

test("TOTP matches the RFC 6238 SHA-1 six-digit test vector",()=>{
  const secret=base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(totp(secret,59000),"287082");
  assert.equal(verifyTotp(secret,"287082",59000),true);
  assert.equal(verifyTotp(secret,"000000",59000),false);
});

test("TOTP accepts only the adjacent 30-second window",()=>{
  const secret=base32Encode(crypto.randomBytes(20));
  const now=Date.now();
  const code=totp(secret,now);
  assert.equal(verifyTotp(secret,code,now+30000),true);
  assert.equal(verifyTotp(secret,code,now+120000),false);
  assert.equal(verifyTotp(secret,"12AB56",now),false);
});

test("TOTP secrets are encrypted with authenticated AES-256-GCM",()=>{
  const key=crypto.randomBytes(32);
  const encrypted=encryptSecret("JBSWY3DPEHPK3PXP",key);
  assert.notEqual(encrypted,"JBSWY3DPEHPK3PXP");
  assert.equal(decryptSecret(encrypted,key),"JBSWY3DPEHPK3PXP");
  assert.throws(()=>decryptSecret(encrypted,crypto.randomBytes(32)));
});

test("recovery codes are unique, one-time candidates with normalized hashes",()=>{
  const codes=generateRecoveryCodes(10);
  assert.equal(codes.length,10);
  assert.equal(new Set(codes).size,10);
  assert.equal(hashRecoveryCode(codes[0]),hashRecoveryCode(codes[0].replaceAll("-"," ")));
  assert.notEqual(hashRecoveryCode(codes[0]),hashRecoveryCode(codes[1]));
});
