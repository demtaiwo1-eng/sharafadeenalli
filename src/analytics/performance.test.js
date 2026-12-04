const test=require("node:test");
const assert=require("node:assert/strict");
const {buildPerformanceReport}=require("./performance");

test("calculates transparent post and comment ratios",()=>{
 const report=buildPerformanceReport({
  days:30,
  posts:[
   {platform:"youtube",commentCount:4,questionCount:2,text:"A post",url:"https://example.com/1"},
   {platform:"reddit",commentCount:0,questionCount:0,text:"Another post",url:"https://example.com/2"}
  ],
  hashtags:[{hashtag:"oyo",postCount:2,commentCount:4}],
  commentThemes:[{key:"education",label:"Education",posts:3}]
 });
 assert.equal(report.sample.posts,2);
 assert.equal(report.sample.comments,4);
 assert.equal(report.metrics.commentsPerPost,2);
 assert.equal(report.metrics.questionSharePct,50);
 assert.equal(report.metrics.commentCoveragePct,50);
 assert.equal(report.topHashtags[0].discussionVsBaselinePct,100);
 assert.equal(report.topHashtags[0].sampleReliable,false);
});


test("calculates mention velocity and seven-day discussion growth from dated posts",()=>{
 const now=new Date("2026-12-04T12:00:00.000Z");
 const posts=[
  ...[1,2,3,4,5].map((day,index)=>({publishedAt:new Date(now.getTime()-day*86400000).toISOString(),commentCount:0,questionCount:0})),
  ...[8,9].map(day=>({publishedAt:new Date(now.getTime()-day*86400000).toISOString(),commentCount:0,questionCount:0}))
 ];
 const report=buildPerformanceReport({posts,hashtags:[],commentThemes:[],days:30,now});
 assert.equal(report.metrics.mentionVelocityPerDay,Number((7/30).toFixed(2)));
 assert.equal(report.metrics.recent7Posts,5);
 assert.equal(report.metrics.previous7Posts,2);
 assert.equal(report.metrics.discussionGrowthPct,150);
 assert.ok(report.recommendations.some(item=>item.title==="Discussion volume is rising"));
 assert.equal(report.metrics.responseTimeMedianHours,null);
 assert.equal(report.metrics.contentInteractionRatePct,null);
});

test("does not invent performance conclusions from empty data",()=>{
 const report=buildPerformanceReport({posts:[],hashtags:[],commentThemes:[]});
 assert.equal(report.sample.posts,0);
 assert.equal(report.metrics.commentsPerPost,0);
 assert.match(report.recommendations[0].title,/Insufficient/);
 assert.ok(report.limitations.some(x=>x.includes("not a representative survey")));
});
