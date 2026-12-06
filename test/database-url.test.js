const test = require("node:test");
const assert = require("node:assert/strict");
const { secureDatabaseUrl } = require("../src/config/database-url");

test("database URL defaults to explicit verify-full TLS and preserves existing query options",()=>{
  const result=new URL(secureDatabaseUrl("postgresql://user:pass@host.example/db?sslmode=require&connect_timeout=5"));
  assert.equal(result.searchParams.get("sslmode"),"verify-full");
  assert.equal(result.searchParams.get("connect_timeout"),"5");
  assert.equal(result.hostname,"host.example");
  assert.equal(result.password,"pass");
});

test("database URL permits explicit TLS disable only when requested",()=>{
  const result=new URL(secureDatabaseUrl("postgresql://user:pass@host.example/db?sslmode=require","disable"));
  assert.equal(result.searchParams.get("sslmode"),"disable");
});

test("database URL rejects missing values",()=>{
  assert.throws(()=>secureDatabaseUrl(""),/database_url_required/);
});
