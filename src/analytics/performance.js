function buildPerformanceReport({ posts = [], hashtags = [], commentThemes = [], days = 30, periodLabel = null, now = new Date() }) {
  const totalPosts = posts.length;
  const totalComments = posts.reduce((sum, post) => sum + Math.max(0, Number(post.commentCount) || 0), 0);
  const postsWithComments = posts.filter(post => Number(post.commentCount) > 0).length;
  const questionComments = posts.reduce((sum, post) => sum + Math.max(0, Number(post.questionCount) || 0), 0);
  const commentDensity = totalPosts ? totalComments / totalPosts : 0;
  const questionShare = totalComments ? questionComments / totalComments : 0;
  const coverage = totalPosts ? postsWithComments / totalPosts : 0;
  const nowMs = new Date(now).getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  const recent7Posts = posts.filter(post => {
    const published = Date.parse(post.publishedAt || "");
    return Number.isFinite(published) && published >= nowMs - 7 * dayMs && published <= nowMs;
  }).length;
  const previous7Posts = posts.filter(post => {
    const published = Date.parse(post.publishedAt || "");
    return Number.isFinite(published) && published >= nowMs - 14 * dayMs && published < nowMs - 7 * dayMs;
  }).length;
  const discussionGrowthPct = previous7Posts > 0 ? Number((((recent7Posts - previous7Posts) / previous7Posts) * 100).toFixed(1)) : null;
  const earliestPost = posts.map(post => Date.parse(post.publishedAt || "")).filter(Number.isFinite).sort((a,b)=>a-b)[0];
  const observedDays = days == null ? Math.max(1, Math.ceil((nowMs - (earliestPost || nowMs)) / dayMs)) : Math.max(1, Number(days) || 1);
  const mentionVelocityPerDay = Number((totalPosts / observedDays).toFixed(2));

  const hashtagMetrics = hashtags.map(tag => {
    const taggedPosts = Math.max(0, Number(tag.postCount) || 0);
    const taggedComments = Math.max(0, Number(tag.commentCount) || 0);
    const perPost = taggedPosts ? taggedComments / taggedPosts : 0;
    const relativeDiscussion = commentDensity > 0 ? perPost / commentDensity : null;
    return {
      hashtag: String(tag.hashtag || "").startsWith("#") ? String(tag.hashtag) : "#" + String(tag.hashtag || ""),
      posts: taggedPosts,
      comments: taggedComments,
      commentsPerPost: Number(perPost.toFixed(2)),
      discussionVsBaselinePct: relativeDiscussion == null ? null : Math.round(relativeDiscussion * 100),
      sampleReliable: taggedPosts >= 3
    };
  }).sort((a,b) => b.posts-a.posts || b.comments-a.comments).slice(0,20);

  const recommendations = [];
  if (!totalPosts) {
    recommendations.push({ priority:"high", title:"Insufficient collected data", action:"Check provider coverage and collection permissions before interpreting performance. No conclusions can be drawn from an empty sample." });
  } else {
    if (!totalComments) {
      recommendations.push({ priority:"medium", title:"No comments in this sample", action:"The connected APIs returned no stored comments for these posts. Check comment permissions and provider coverage; do not interpret this as lack of public interest." });
    }
    if (questionComments > 0) {
      recommendations.push({ priority:"high", title:"Public questions need evidence-led answers", action:"Review the source-linked questions and prepare a factual FAQ with dates, responsible agencies and primary-source links. Track whether each question receives a verified answer." });
    }
    if (discussionGrowthPct != null && discussionGrowthPct >= 30) {
      recommendations.push({ priority:"medium", title:"Discussion volume is rising", action:"Collected posts in the latest seven days are up " + discussionGrowthPct + "% against the previous seven days. Inspect source-linked topics and verify claims before publishing a response." });
    }
    const leadingTheme = commentThemes[0];
    if (leadingTheme && leadingTheme.posts >= 3) {
      recommendations.push({ priority:"medium", title:"Recurring discussion theme: " + leadingTheme.label, action:"Prepare a neutral, source-cited explainer on this issue and clearly separate confirmed information, proposals and unresolved claims." });
    }
    const reliableTag = hashtagMetrics.find(tag => tag.sampleReliable && tag.discussionVsBaselinePct != null);
    if (reliableTag && reliableTag.discussionVsBaselinePct >= 125) {
      recommendations.push({ priority:"low", title:"Above-baseline discussion association: " + reliableTag.hashtag, action:"Inspect the underlying public threads and context. This is a comment-volume association, not proof of reach, approval or causal hashtag effectiveness." });
    }
    if (coverage < 0.2 && totalPosts >= 10) {
      recommendations.push({ priority:"medium", title:"Sparse comment coverage", action:"Verify whether each platform actually exposes comments and whether the collector is saving replies. Compare only sources with equivalent permissions and collection windows." });
    }
    if (!recommendations.length) {
      recommendations.push({ priority:"low", title:"Continue evidence monitoring", action:"Keep tracking source coverage, recurring public questions and verified outcomes. Reassess when the sample grows." });
    }
  }

  return {
    reportType:"performance",
    title:"Post, hashtag and comment performance",
    scope:{ geography:"Oyo State, Nigeria", periodDays:days, periodLabel:periodLabel || (days == null ? "All-time" : "Last " + days + " days") },
    sample:{ posts:totalPosts, comments:totalComments, postsWithComments, questionComments },
    formulas:{
      mentionVelocityPerDay:"collected posts ÷ selected reporting-window days",
      discussionGrowthPct:"(posts in latest 7 days − posts in previous 7 days) ÷ posts in previous 7 days × 100",
      commentsPerPost:"total collected comments ÷ collected posts",
      questionSharePct:"comments containing a question marker ÷ collected comments × 100",
      commentCoveragePct:"posts with at least one stored comment ÷ collected posts × 100",
      hashtagDiscussionVsBaselinePct:"(comments per post for posts carrying the hashtag ÷ overall comments per post) × 100; 100 is the sample baseline"
    },
    metrics:{
      mentionVelocityPerDay,
      recent7Posts,
      previous7Posts,
      discussionGrowthPct,
      responseTimeMedianHours:null,
      contentInteractionRatePct:null,
      commentsPerPost:Number(commentDensity.toFixed(2)),
      questionSharePct:Number((questionShare*100).toFixed(1)),
      commentCoveragePct:Number((coverage*100).toFixed(1))
    },
    platformBreakdown:Object.values(posts.reduce((acc,post)=>{
      const key=post.platform||"unknown";
      if(!acc[key])acc[key]={platform:key,posts:0,comments:0};
      acc[key].posts++;
      acc[key].comments+=Math.max(0,Number(post.commentCount)||0);
      return acc;
    },{})).map(x=>({...x,commentsPerPost:Number((x.comments/Math.max(1,x.posts)).toFixed(2))})).sort((a,b)=>b.posts-a.posts),
    topHashtags:hashtagMetrics,
    commentThemes:commentThemes.slice(0,8),
    mostDiscussedPosts:posts.slice().sort((a,b)=>(Number(b.commentCount)||0)-(Number(a.commentCount)||0)).slice(0,10).map(post=>({
      platform:post.platform, url:post.url, publishedAt:post.publishedAt,
      excerpt:String(post.text||"").slice(0,320),
      comments:Number(post.commentCount)||0, questionComments:Number(post.questionCount)||0
    })),
    recommendations,
    limitations:[
      "This is a description of records accessible to the connected APIs, not a representative survey of Oyo residents.",
      "Comments per post is not an engagement rate. The current stored data does not consistently include impressions, reach, likes, shares or follower counts.",
      "Response time is not calculated because the current source records do not reliably distinguish an authorised Page response from another commenter.",
      "Content interaction rate is unavailable until approved Page Insights reach/impression metrics are collected and validated.",
      "Hashtag discussion association is not evidence that a hashtag caused more discussion or that readers support a person or position.",
      "Comment theme labels are keyword-based and require human review for Yoruba, Pidgin, sarcasm, context and disputed claims.",
      "Only comments returned and stored by the connected providers are counted; private content and unavailable comments are not inferred."
    ],
    generatedAt:new Date().toISOString()
  };
}
module.exports={buildPerformanceReport};
