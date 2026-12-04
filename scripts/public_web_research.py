#!/usr/bin/env python3
"""Collect public search-result metadata for CampTech Oyo using Selenium + Chromium.

Stores titles, short snippets, source URLs and publication dates where available.
Does not copy full articles, bypass logins, defeat CAPTCHAs, or scrape private profiles.
Search providers can rate-limit or block automated access.
"""
from __future__ import annotations
import argparse, hashlib, json, os, re, sys, time, urllib.parse, urllib.request, urllib.robotparser
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from selenium import webdriver
from selenium.common.exceptions import TimeoutException, WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

API_BASE = os.getenv("CAMPTECH_API_BASE_URL", "https://camptech-oyo-api.onrender.com").rstrip("/")
SEARCH_URL = "https://html.duckduckgo.com/html/"
USER_AGENT = "CampTechOyoPublicResearch/1.0 (public news indexing)"
DEFAULT_QUERIES = [
    '"Sarafadeen Alli"', '"Sarafadeen" Oyo', '"Sharafadeen Alli"',
    '"Senator Alli" Oyo', '"Alli" "Oyo State" senator',
    '"Oyo State" governance', '"Oyo State" infrastructure',
    '"Oyo State" education', '"Oyo State" health', '"Oyo State" economy jobs',
    '"Oyo State" agriculture', '"Oyo State" security',
    '"Ibadan" public policy', '"Oyo State" local government development',
]
TOPICS = [
    ("Governance", r"govern|senator|assembly|policy|leadership|bill|legislat|accountab|public service"),
    ("Infrastructure", r"road|bridge|transport|electric|power|water|housing|flood|infrastruct"),
    ("Economy & jobs", r"job|work|business|market|econom|investment|salary|trade|price|cost"),
    ("Education", r"school|student|teacher|education|university|training|scholarship"),
    ("Health", r"health|hospital|clinic|medical|vaccine|doctor|patient"),
    ("Agriculture", r"farm|agricultur|food|crop|farmer|livestock"),
    ("Security", r"security|police|crime|kidnap|safety|violence"),
]
DATE_META = ['meta[property="article:published_time"]','meta[name="date"]',
             'meta[name="pubdate"]','meta[name="publish-date"]',
             'meta[itemprop="datePublished"]','time[datetime]']

def clean(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip())

def short_snippet(value: str, max_words: int = 25) -> str:
    return " ".join(clean(value).split()[:max_words])

def classify_topic(text: str) -> str:
    for label, pattern in TOPICS:
        if re.search(pattern, text or "", re.I): return label
    return "General"

def source_name(url: str) -> str:
    host = (urlparse(url).hostname or "Unknown").lower()
    return host[4:] if host.startswith("www.") else host

def canonical_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname: return ""
    query = [(k,v) for k,v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
             if not k.lower().startswith("utm_") and k.lower() not in {"fbclid","gclid","ref","source"}]
    return urllib.parse.urlunparse((parsed.scheme,parsed.netloc,parsed.path.rstrip("/") or "/","",
                                    urllib.parse.urlencode(query),""))

def build_driver(headless: bool = True) -> webdriver.Chrome:
    options = webdriver.ChromeOptions()
    if headless: options.add_argument("--headless=new")
    for arg in ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--window-size=1440,1100","--lang=en-NG"]:
        options.add_argument(arg)
    options.add_argument("--user-agent="+USER_AGENT)
    options.page_load_strategy = "eager"
    return webdriver.Chrome(options=options)

def robots_allows(url: str) -> bool:
    parsed=urlparse(url); robots_url=f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    parser=urllib.robotparser.RobotFileParser(); parser.set_url(robots_url)
    try:
        request=urllib.request.Request(robots_url,headers={"User-Agent":USER_AGENT})
        with urllib.request.urlopen(request,timeout=8) as response:
            parser.parse(response.read(256_000).decode("utf-8","replace").splitlines())
        return parser.can_fetch(USER_AGENT,url)
    except Exception:
        return False

def extract_search_results(driver: webdriver.Chrome) -> list[dict[str,str]]:
    results=[]
    for card in driver.find_elements(By.CSS_SELECTOR,".result"):
        links=card.find_elements(By.CSS_SELECTOR,"a.result__a") or card.find_elements(By.CSS_SELECTOR,"a[data-testid='result-title-a']")
        if not links: continue
        title=clean(links[0].text); href=canonical_url(links[0].get_attribute("href") or "")
        snippets=card.find_elements(By.CSS_SELECTOR,".result__snippet")
        snippet=short_snippet(snippets[0].text if snippets else "")
        if title and href: results.append({"title":title[:500],"url":href,"snippet":snippet})
    return results

def enrich_from_page(driver: webdriver.Chrome, url: str) -> dict[str,str]:
    if not robots_allows(url): return {}
    try:
        driver.get(url)
        WebDriverWait(driver,8).until(lambda d:d.execute_script("return document.readyState") in ("interactive","complete"))
        description=""
        for selector in ('meta[property="og:description"]','meta[name="description"]','meta[name="twitter:description"]'):
            nodes=driver.find_elements(By.CSS_SELECTOR,selector)
            if nodes and nodes[0].get_attribute("content"):
                description=short_snippet(nodes[0].get_attribute("content")); break
        published=""
        for selector in DATE_META:
            nodes=driver.find_elements(By.CSS_SELECTOR,selector)
            if nodes:
                published=nodes[0].get_attribute("content") or nodes[0].get_attribute("datetime") or ""
                if published: break
        if not published:
            published=str(driver.execute_script("""
              for(const n of document.querySelectorAll('script[type="application/ld+json"]')) {
                try { const x=JSON.parse(n.textContent), a=Array.isArray(x)?x:[x];
                  for(const v of a){if(v.datePublished)return v.datePublished;
                    if(v['@graph']){const g=v['@graph'].find(z=>z.datePublished);if(g)return g.datePublished;}}
                } catch(e){} } return '';
            """) or "")
        return {"pageDescription":description,"publishedAt":published[:80]}
    except (TimeoutException,WebDriverException):
        return {}

def collect(queries: list[str], pages_per_query: int, delay: float, visit_pages: int, headless: bool=True) -> list[dict[str,Any]]:
    driver=build_driver(headless); records={}
    try:
        for query in queries:
            print(f"[search] {query}",flush=True)
            query_keys=[]
            for page in range(pages_per_query):
                target=SEARCH_URL+"?"+urllib.parse.urlencode({"q":query,"s":page*30})
                try:
                    driver.get(target)
                    WebDriverWait(driver,12).until(lambda d:d.find_elements(By.CSS_SELECTOR,".result") or d.find_elements(By.CSS_SELECTOR,"form#challenge-form"))
                    if driver.find_elements(By.CSS_SELECTOR,"form#challenge-form"):
                        print("[blocked] Search challenge detected; stopping this query.",file=sys.stderr); break
                    page_results=extract_search_results(driver)
                except (TimeoutException,WebDriverException) as exc:
                    print(f"[warning] {query}: {exc.__class__.__name__}",file=sys.stderr); break
                if not page_results: break
                for item in page_results:
                    url=item["url"]; key=hashlib.sha256(url.encode()).hexdigest()
                    if key in records:
                        if query not in records[key]["queries"]: records[key]["queries"].append(query)
                        if len(item["snippet"])>len(records[key]["snippet"]): records[key]["snippet"]=item["snippet"]
                        continue
                    now=datetime.now(timezone.utc).isoformat()
                    records[key]={"searchQuery":query,"queries":[query],"title":item["title"],"snippet":item["snippet"],
                      "sourceUrl":url,"sourceName":source_name(url),"publishedAt":None,"retrievedAt":now,
                      "topic":classify_topic(item["title"]+" "+item["snippet"]),
                      "metadata":{"provider":"DuckDuckGo HTML search","page":page+1}}
                    query_keys.append(key)
                if len(page_results)<5: break
                time.sleep(delay)
            for key in query_keys[:visit_pages]:
                record=records[key]; details=enrich_from_page(driver,record["sourceUrl"])
                record["metadata"].update({"publisherMetadataChecked":True,**details})
                if details.get("pageDescription") and len(details["pageDescription"])>len(record["snippet"]):
                    record["snippet"]=details["pageDescription"]
                if details.get("publishedAt"):
                    try:
                        parsed=datetime.fromisoformat(details["publishedAt"].replace("Z","+00:00"))
                        if parsed.tzinfo is None: parsed=parsed.replace(tzinfo=timezone.utc)
                        record["publishedAt"]=parsed.astimezone(timezone.utc).isoformat()
                    except ValueError: pass
                time.sleep(delay)
    finally: driver.quit()
    return list(records.values())

def upload(records: list[dict[str,Any]], api_base: str, token: str, batch_size: int=50) -> dict[str,int]:
    accepted=duplicates=0
    for start in range(0,len(records),batch_size):
        payload=json.dumps({"items":records[start:start+batch_size]}).encode()
        request=urllib.request.Request(api_base+"/v1/admin/monitoring/web-research",data=payload,
          headers={"Content-Type":"application/json","Authorization":"Bearer "+token},method="POST")
        with urllib.request.urlopen(request,timeout=30) as response:
            result=json.loads(response.read().decode()); accepted+=int(result.get("accepted",0)); duplicates+=int(result.get("duplicates",0))
    return {"accepted":accepted,"duplicates":duplicates}

def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--query",action="append",dest="queries",help="Search one keyword/query; repeat to add more.")
    parser.add_argument("--pages",type=int,default=2,help="Result pages per query (1-5).")
    parser.add_argument("--delay",type=float,default=2.5,help="Minimum delay between requests in seconds.")
    parser.add_argument("--visit-pages",type=int,default=4,help="Robots-allowed publisher pages per query to inspect for metadata (0-10).")
    parser.add_argument("--output",default="artifacts/public-web-research.json")
    parser.add_argument("--headed",action="store_true",help="Show Chromium.")
    parser.add_argument("--no-upload",action="store_true")
    args=parser.parse_args()
    if not 1<=args.pages<=5 or not 0<=args.visit_pages<=10 or args.delay<1: parser.error("Use 1-5 pages, 0-10 publisher pages, and at least 1-second delay.")
    records=collect(args.queries or DEFAULT_QUERIES,args.pages,args.delay,args.visit_pages,not args.headed)
    output=Path(args.output); output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps({"generatedAt":datetime.now(timezone.utc).isoformat(),"count":len(records),"items":records},ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"[saved] {len(records)} unique public results -> {output}")
    if not args.no_upload:
        token=os.getenv("ADMIN_API_TOKEN","")
        if not token:
            print("[local-only] Set ADMIN_API_TOKEN to upload results.",file=sys.stderr); return 2
        totals=upload(records,API_BASE,token)
        print(f"[uploaded] {totals['accepted']} new; {totals['duplicates']} duplicates")
    return 0

if __name__=="__main__": raise SystemExit(main())
