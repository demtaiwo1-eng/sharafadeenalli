const test=require("node:test");
const assert=require("node:assert/strict");
const {LGA_DIRECTORY,FEDERAL_CONSTITUENCIES,STATE_CONSTITUENCIES,SENATORIAL_DISTRICTS,containsNamedArea,buildGeographyCoverage}=require("../src/monitoring/geography");

test("Oyo official geographic directory has 33 LGAs, 14 federal and 32 state constituencies",()=>{
  assert.equal(LGA_DIRECTORY.length,33);
  assert.equal(FEDERAL_CONSTITUENCIES.length,14);
  assert.equal(STATE_CONSTITUENCIES.length,32);
  assert.equal(SENATORIAL_DISTRICTS.length,3);
  assert.equal(new Set(LGA_DIRECTORY.map(x=>x.name)).size,33);
});

test("geographic matching avoids Ibadan North prefix collisions",()=>{
  assert.equal(containsNamedArea("Meeting held in Ibadan North-East",LGA_DIRECTORY.find(x=>x.name==="Ibadan North")),false);
  assert.equal(containsNamedArea("Meeting held in Ibadan North-East",LGA_DIRECTORY.find(x=>x.name==="Ibadan North-East")),true);
});

test("coverage counts only explicit named area mentions and keeps source classes",()=>{
  const records=[
    {record_type:"social_post",text:"Public meeting in Ibadan North and Akinyele",published_at:"2026-12-01T10:00:00Z"},
    {record_type:"social_thread",text:"Oyo Central discussion; no local support claim",published_at:"2026-12-02T10:00:00Z"},
    {record_type:"public_update",text:"Road project announced in Ogbomoso North",published_at:"2026-12-03T10:00:00Z"}
  ];
  const result=buildGeographyCoverage(records,90,"2026-12-04T00:00:00Z");
  assert.equal(result.sample.totalRecords,3);
  assert.equal(result.sample.socialPosts,1);
  assert.equal(result.sample.publicReplies,1);
  assert.equal(result.sample.publishedUpdates,1);
  assert.equal(result.lgas.find(x=>x.name==="Ibadan North").recordCount,1);
  assert.equal(result.lgas.find(x=>x.name==="Akinyele").recordCount,1);
  assert.equal(result.lgas.find(x=>x.name==="Ogbomoso North").recordCount,1);
  assert.equal(result.senatorialDistricts.find(x=>x.name==="Oyo Central").recordCount,1);
  assert.match(result.methodology,/not voter counts/);
});
