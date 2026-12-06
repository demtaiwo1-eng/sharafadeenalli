"use strict";

const crypto = require("node:crypto");
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(input) {
  const bytes = Buffer.from(input);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input) {
  const value = String(input || "").toUpperCase().replace(/=+$/,"").replace(/[^A-Z2-7]/g,"");
  let bits = 0;
  let buffer = 0;
  const output = [];
  for (const char of value) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("invalid_base32_secret");
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function totp(secret, now = Date.now()) {
  const key = base32Decode(secret);
  const counter = BigInt(Math.floor(Number(now) / 30000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = crypto.createHmac("sha1", key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, "0");
}

function verifyTotp(secret, code, now = Date.now(), window = 1) {
  const supplied = String(code || "").replace(/\s+/g,"");
  if (!/^\d{6}$/.test(supplied)) return false;
  const suppliedBuffer = Buffer.from(supplied);
  for (let offset = -window; offset <= window; offset++) {
    const expectedBuffer = Buffer.from(totp(secret, Number(now) + offset * 30000));
    if (crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) return true;
  }
  return false;
}

function encryptSecret(secret, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("mfa_encryption_key_must_be_32_bytes");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(secret),"utf8"),cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv,tag,ciphertext].map(part=>part.toString("base64url")).join(".");
}

function decryptSecret(payload, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("mfa_encryption_key_must_be_32_bytes");
  const parts=String(payload||"").split(".");
  if(parts.length!==3)throw new Error("invalid_encrypted_mfa_secret");
  const [iv,tag,ciphertext]=parts.map(part=>Buffer.from(part,"base64url"));
  const decipher=crypto.createDecipheriv("aes-256-gcm",key,iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext),decipher.final()]).toString("utf8");
}

function hashRecoveryCode(code) {
  const normalized=String(code||"").replace(/[^a-z0-9]/gi,"").toUpperCase();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function generateRecoveryCodes(count = 10) {
  return Array.from({length:Math.max(1,Math.min(Number(count)||10,20))},()=>{
    const raw=crypto.randomBytes(8).toString("hex").toUpperCase();
    return raw.match(/.{4}/g).join("-");
  });
}

module.exports={base32Encode,base32Decode,totp,verifyTotp,encryptSecret,decryptSecret,hashRecoveryCode,generateRecoveryCodes};
