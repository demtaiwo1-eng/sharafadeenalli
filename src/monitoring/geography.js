const LGA_DIRECTORY = [
  ["Afijio","Oyo"],["Akinyele","Ibadan"],["Atiba","Oyo"],["Atisbo","Oke-Ogun"],["Egbeda","Ibadan"],
  ["Ibadan North","Ibadan"],["Ibadan North-East","Ibadan"],["Ibadan North-West","Ibadan"],
  ["Ibadan South-East","Ibadan"],["Ibadan South-West","Ibadan"],["Ibarapa Central","Ibarapa"],
  ["Ibarapa East","Ibarapa"],["Ibarapa North","Ibarapa"],["Ido","Ibadan"],["Irepo","Oke-Ogun"],
  ["Iseyin","Oke-Ogun"],["Itesiwaju","Oke-Ogun"],["Iwajowa","Oke-Ogun"],["Kajola","Oke-Ogun"],
  ["Lagelu","Ibadan"],["Ogbomoso North","Ogbomoso"],["Ogbomoso South","Ogbomoso"],
  ["Ogo-Oluwa","Ogbomoso"],["Olorunsogo","Ogbomoso"],["Oluyole","Ibadan"],["Ona-Ara","Ibadan"],
  ["Oorelope","Oke-Ogun"],["Oriire","Oke-Ogun"],["Oyo East","Oyo"],["Oyo West","Oyo"],
  ["Saki East","Oke-Ogun"],["Saki West","Oke-Ogun"],["Surulere","Ogbomoso"]
].map(([name,zone])=>({name,zone,aliases:({
  "Ibadan North-East":["Ibadan North East"],"Ibadan North-West":["Ibadan North West"],
  "Ibadan South-East":["Ibadan South East"],"Ibadan South-West":["Ibadan South West"],
  "Ogo-Oluwa":["Ogo Oluwa"],"Ona-Ara":["Ona Ara"],"Oorelope":["Orelope"],"Oriire":["Ori Ire"],
  "Ogbomoso North":["Ogbomosho North"],"Ogbomoso South":["Ogbomosho South"]
}[name]||[])}));

const FEDERAL_CONSTITUENCIES = [
  "Afijio/Oyo East/Oyo West/Atiba","Akinyele/Lagelu","Egbeda/Ona-Ara","Ibadan North",
  "Ibadan North-East/Ibadan South-East","Ibadan North-West/Ibadan South-West",
  "Ibarapa Central/Ibarapa North","Ibarapa East/Ido","Irepo/Oorelope/Olorunsogo",
  "Iseyin/Itesiwaju/Kajola/Iwajowa","Ogbomoso North/Ogbomoso South/Oriire",
  "Ogo-Oluwa/Surulere","Oluyole","Saki East/Saki West/Atisbo"
].map(name=>({name,aliases:({
  "Afijio/Oyo East/Oyo West/Atiba":["Afijio/Oyo East/Oyo West/ Atiba"],
  "Irepo/Oorelope/Olorunsogo":["Irepo/Orelope/Olorunsogo"],
  "Ogbomoso North/Ogbomoso South/Oriire":["Ogbomosho North/South/Orire"],
  "Saki East/Saki West/Atisbo":["Atisbo/Saki East/Saki West"]
}[name]||[])}));

const STATE_CONSTITUENCIES = [
  "Afijio","Akinyele I","Akinyele II","Atiba","Atisbo/Saki East","Egbeda",
  "Ibadan North I","Ibadan North II","Ibadan North-East I","Ibadan North-East II",
  "Ibadan North-West","Ibadan South-East I","Ibadan South-East II",
  "Ibadan South-West I","Ibadan South-West II","Ibarapa East",
  "Ibarapa North & Ibarapa Central","Ido","Irepo & Olorunsogo","Iseyin & Itesiwaju",
  "Iwajowa","Kajola","Lagelu","Ogbomoso North","Ogbomoso South","Ogo-Oluwa/Surulere",
  "Oluyole","Ona-Ara","Oorelope","Oriire","Oyo West/Oyo East","Saki West"
].map(name=>({name,aliases:({
  "Ibarapa North & Ibarapa Central":["Ibarapa North and Ibarapa Central"],
  "Irepo & Olorunsogo":["Irepo and Olorunsogo"],"Iseyin & Itesiwaju":["Iseyin and Itesiwaju"],
  "Ogo-Oluwa/Surulere":["Ogo Oluwa/Surulere"],"Oyo West/Oyo East":["Oyo West and Oyo East"],
  "Atisbo/Saki East":["Saki East and Atisbo"]
}[name]||[])}));

const SENATORIAL_DISTRICTS=["Oyo Central","Oyo North","Oyo South"].map(name=>({name,aliases:[]}));

function escapeRegExp(value){return String(value).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
function containsNamedArea(text,entry){
  const names=[entry.name,...(entry.aliases||[])];
  return names.some(name=>{
    const pattern=new RegExp("(^|[^\\p{L}\\p{N}])"+escapeRegExp(name)+"(?=$|[^\\p{L}\\p{N}-])","iu");
    return pattern.test(String(text||""));
  });
}
function summarizeAreas(records,entries){
  return entries.map(entry=>{
    const matches=records.filter(record=>containsNamedArea(record.text,entry));
    const latest=matches.reduce((value,record)=>{
      const time=record.published_at?new Date(record.published_at).getTime():NaN;
      return Number.isFinite(time)&&time>value?time:value;
    },0);
    return {name:entry.name,...(entry.zone?{zone:entry.zone}:{}),recordCount:matches.length,lastMentionAt:latest?new Date(latest).toISOString():null};
  });
}
function buildGeographyCoverage(records,periodDays=180,generatedAt=new Date().toISOString()){
  const posts=records.filter(x=>x.record_type==="social_post").length;
  const replies=records.filter(x=>x.record_type==="social_thread").length;
  const updates=records.filter(x=>x.record_type==="public_update").length;
  return {
    generatedAt,periodDays,
    methodology:"Counts unique collected source records whose text explicitly names an area. A record may mention more than one area. These counts measure source coverage only; they are not voter counts, support, sentiment, turnout, candidate performance or win probability. Collection is subject-anchored and not a representative sample of Oyo residents.",
    sample:{totalRecords:records.length,socialPosts:posts,publicReplies:replies,publishedUpdates:updates},
    totals:{lgas:LGA_DIRECTORY.length,federalConstituencies:FEDERAL_CONSTITUENCIES.length,stateConstituencies:STATE_CONSTITUENCIES.length,senatorialDistricts:SENATORIAL_DISTRICTS.length},
    lgas:summarizeAreas(records,LGA_DIRECTORY),
    federalConstituencies:summarizeAreas(records,FEDERAL_CONSTITUENCIES),
    stateConstituencies:summarizeAreas(records,STATE_CONSTITUENCIES),
    senatorialDistricts:summarizeAreas(records,SENATORIAL_DISTRICTS)
  };
}
module.exports={LGA_DIRECTORY,FEDERAL_CONSTITUENCIES,STATE_CONSTITUENCIES,SENATORIAL_DISTRICTS,containsNamedArea,buildGeographyCoverage};
