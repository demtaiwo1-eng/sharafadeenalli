# Meta Page and Instagram comment access

## What the collector can read

CampTech uses Meta Login for Business and only reads content from Facebook Pages and linked Instagram professional accounts that the connected account is authorised to access.

- Facebook Page posts: `pages_read_engagement` and `pages_read_user_content`.
- Facebook comments written by other people: `pages_read_user_content` is the missing grant currently blocking collection.
- Page discovery: `pages_show_list`.
- Linked Instagram media: `instagram_basic` plus an eligible professional account linked to an accessible Page.
- Instagram comments: `instagram_manage_comments` is the missing grant currently blocking collection.
- The person connecting must have the required Page task/access (Meta documents Page content access for people with CREATE_CONTENT, MANAGE, or MODERATE tasks).

The latest live diagnostics showed two accessible Pages and 16 Page posts, but no Facebook comments because `pages_read_user_content` was absent. They showed one linked Instagram professional account and nine media items, but no Instagram comments because `instagram_manage_comments` was absent.

## Meta Developer configuration that must be changed

A reconnect alone cannot add a permission that is not included in the Login for Business configuration.

1. Open the Meta app used by CampTech Oyo in [Meta for Developers](https://developers.facebook.com/apps/).
2. Open the Facebook Login for Business use case and its Configurations.
3. Edit the configuration whose ID is stored in Render as `META_LOGIN_CONFIG_ID`.
4. Add/request `pages_read_user_content` and `instagram_manage_comments`. Keep `pages_show_list`, `pages_read_engagement`, and `instagram_basic`.
5. If Meta requires it, complete App Review / Advanced Access and business verification for those permissions.
6. Confirm the connected Facebook identity has access to the intended Page and its required Page task.
7. Return to CampTech Oyo and reconnect Facebook and Instagram once the configuration has been saved.

For the current polling collector, `pages_manage_metadata` is not required just to read comments. It is needed for Meta webhook subscriptions; this implementation polls the Graph API.

If Meta does not offer either missing permission in the configuration, the restriction must be resolved in the Meta app/use-case setup or through Meta review. The backend cannot bypass Meta's permission gate.

## What the code does after permission is granted

- On OAuth callback, the backend calls Meta's `/me/permissions` endpoint and stores the actual granted permissions. This avoids relying on a token response that may omit scopes.
- The collector reads up to 200 recent posts/media items per authorised Page/account (with bounded pagination), including posts without Oyo keywords. Analytics labels those without Oyo place-name evidence as `oyo_unconfirmed` instead of silently dropping them.
- It reads up to 100 comments per eligible post, across up to 20 posts per collection run by default.
- Completed post/media IDs rotate across recent runs so older eligible posts are not starved by the newest posts.
- Comment text is stored in `social_threads`; extracted terms are indexed in `post_keywords`.
- Commenter names and profile identifiers are deliberately not stored.

Limits can be adjusted with `META_COMMENT_POSTS_PER_RUN` (default 25; maximum 50) and `META_COMMENTS_PER_POST` (maximum 100). Meta API quotas, Page access, comment settings, app review, and Graph API limits still apply.

## Analytics boundary

The analytics layer reports aggregate public-discourse trends, issue themes, source coverage, uncertainty, and evidence gaps. It does not infer individual voter preferences, build individual political profiles, or target people with political persuasion.
