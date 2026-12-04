#!/usr/bin/env python3
"""CampTech Oyo public web discovery collector (Selenium + Chromium).

Searches public search-engine indexes for seed terms independently, expands
related phrases from result pages, visits only publicly accessible result URLs,
checks robots.txt, deduplicates by canonical URL/content hash, and submits
records to the authenticated CampTech research-ingest API.

No login, paywall, CAPTCHA, or access-control bypass is attempted.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.robotparser
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote_plus, urlparse, urlunparse
from urllib.request import Request, urlopen

from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.common.exceptions import TimeoutException, WebDriverException
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By

API_BASE = os.getenv("CAMPTECH_API_BASE_URL", "").rstrip("/")
ADMIN_TOKEN = os.getenv("CAMPTECH_ADMIN_API_TOKEN", "")
OUT = Path("research-output")
OUT.mkdir(exist_ok=True)

SEEDS = [
    "Sharafadeen Alli",
    '"Senator Sharafadeen Alli"',
    "Sarafadeen Alli",
    "Oyo State",
    "Oyo",
    "APC Oyo",
    "Oyo State APC",
    "Oyo APC",
    '"All Progressives Congress" Oyo',
]
EXPANSION_TERMS = [
    "public statements", "official biography", "Senate", "National Assembly",
    "constituency projects", "legislation", "public service", "Oyo governance",
    "Oyo State budget", "Oyo infrastructure", "Ibadan", "Ogbomoso",
    "Oyo North", "Oyo South", "Oyo Central", "Oke Ogun", "Ibarapa",
    "education", "health", "agriculture", "roads", "transport",
    "jobs", "cost of living", "security", "environment", "public finance",
    "party activities", "public policy", "press release", "interview",
]
MAX_QUERIES = int(os.getenv("MAX_QUERIES", "55"))
MAX_PAGES = int(os.getenv("MAX_PAGES", "120"))
RESULTS_PER_QUERY = 10
DELAY = float(os.getenv("CRAWL_DELAY_SECONDS", "2.5"))
HEADLESS = os.getenv("HEADLESS", "true").lower() == "true"
MAX_BODY = 9000

def canonical_url(value: str) -> str | None:
    try:
        p = urlparse(value)
        if p.scheme not in ("http", "https") or not p.netloc:
            return None
        if p.hostname and any(x in p.hostname.lower() for x in ("bing.com", "duckduckgo.com")):
            return None
        return urlunparse((p.scheme, p.netloc.lower(), p.path.rstrip("/") or "/", "", "", ""))
    except Exception:
        return None

def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8", "ignore")).hexdigest()

def normalize_term(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip(" -|:").strip()[:120]

def is_relevant_term(value: str) -> bool:
    phrase = normalize_term(value)
    if not (4 <= len(phrase) <= 100):
        return False
    if re.search(r"^(ai mode|next|previous|past (24 hours|week|month|year)|images|videos|maps|news|shopping|tools|filters?)$", phrase, re.I):
        return False
    if re.search(r"\\b(oyo rooms?|oyo hotels?|oyorooms)\\b", phrase, re.I):
        return False
    return bool(re.search(
        r"(sarafadeen|sharafadeen|sarafadin|sharafadin|senator\\s+(alli|ali)|\\balli\\b|\\bali\\b|\\boyo\\b|ibadan|ogbomosho|ogbomoso|ibarapa|oke[- ]ogun|apc|national assembly|constituency|public service|press release)",
        phrase, re.I
    ))

def make_driver():
    options = Options()
    if HEADLESS:
        options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--disable-gpu")
    options.add_argument("--window-size=1440,1000")
    options.add_argument("--lang=en-NG")
    options.add_argument("--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
    driver = webdriver.Chrome(options=options)
    driver.set_page_load_timeout(30)
    return driver

def bing_search(driver, query):
    driver.get("https://www.bing.com/search?q=" + quote_plus(query) + "&count=" + str(RESULTS_PER_QUERY))
    time.sleep(DELAY)
    soup = BeautifulSoup(driver.page_source, "html.parser")
    results, related = [], set()
    for card in soup.select("li.b_algo"):
        a = card.select_one("h2 a")
        if not a:
            continue
        url = canonical_url(a.get("href", ""))
        if not url:
            continue
        p = card.select_one("p")
        results.append({
            "title": a.get_text(" ", strip=True)[:500],
            "url": url,
            "snippet": p.get_text(" ", strip=True)[:1200] if p else "",
            "query": query,
        })
    for a in soup.select("a[href*='q=']"):
        phrase = normalize_term(a.get_text(" ", strip=True))
        if phrase.lower() != query.lower() and is_relevant_term(phrase):
            related.add(phrase)
    return results, related

def duckduckgo_search(driver, query):
    driver.get("https://html.duckduckgo.com/html/?q=" + quote_plus(query))
    time.sleep(DELAY)
    soup = BeautifulSoup(driver.page_source, "html.parser")
    results, related = [], set()
    for card in soup.select(".result"):
        a = card.select_one(".result__a")
        if not a:
            continue
        url = canonical_url(a.get("href", ""))
        if not url:
            continue
        snippet = card.select_one(".result__snippet")
        results.append({
            "title": a.get_text(" ", strip=True)[:500],
            "url": url,
            "snippet": snippet.get_text(" ", strip=True)[:1200] if snippet else "",
            "query": query,
        })
    for node in soup.select(".related-searches a, a.result__url"):
        phrase = normalize_term(node.get_text(" ", strip=True))
        if is_relevant_term(phrase):
            related.add(phrase)
    return results, related

def robots_allowed(url):
    parsed = urlparse(url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    try:
        req = Request(robots_url, headers={"User-Agent": "CampTechPublicResearchBot/1.0"})
        with urlopen(req, timeout=8) as response:
            content = response.read(256_000).decode("utf-8", "replace")
        parser = urllib.robotparser.RobotFileParser()
        parser.parse(content.splitlines())
        return parser.can_fetch("CampTechPublicResearchBot", url)
    except urllib.error.HTTPError as exc:
        # RFC 9309: a missing robots.txt (404) means no robots rules are published.
        # Keep failing closed for forbidden, rate-limited and server-error responses.
        if exc.code == 404:
            return True
        print(f"[ROBOTS SKIP] {robots_url}: HTTP {exc.code}")
        return False
    except Exception as exc:
        # Fail closed when robots policy cannot be checked.
        print(f"[ROBOTS SKIP] {robots_url}: {type(exc).__name__}")
        return False

def extract_page(driver, result):
    url = result["url"]
    if not robots_allowed(url):
        return None
    try:
        driver.get(url)
        time.sleep(DELAY)
        soup = BeautifulSoup(driver.page_source, "html.parser")
        for node in soup.select("script,style,nav,footer,header,aside,form,noscript,iframe,svg"):
            node.decompose()
        title_tag = soup.find("title")
        title = title_tag.get_text(" ", strip=True) if title_tag else result["title"]
        desc = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
        snippet = (desc.get("content", "") if desc else result["snippet"])[:1200]
        published = ""
        for key, val in [
            ("property", "article:published_time"),
            ("name", "date"),
            ("name", "pubdate"),
            ("itemprop", "datePublished"),
        ]:
            tag = soup.find("meta", attrs={key: val})
            if tag and tag.get("content"):
                published = tag["content"][:80]
                break
        main = soup.find("article") or soup.find("main") or soup.body or soup
        body = re.sub(r"\s+", " ", main.get_text(" ", strip=True)).strip()[:MAX_BODY]
        if len(body) < 120:
            return None
        domain = urlparse(url).netloc.lower()
        return {
            "title": title[:500],
            "snippet": snippet,
            "bodyText": body,
            "url": url,
            "sourceDomain": domain,
            "publishedAt": published,
            "searchQueries": [q.strip() for q in result["query"].split("|") if q.strip()][:10],
            "contentHash": digest(body.lower()),
        }
    except (TimeoutException, WebDriverException) as exc:
        print(f"[PAGE SKIP] {url}: {type(exc).__name__}")
        return None

def discover_queries(driver):
    queries = []
    seen = set()
    # Keep coverage balanced: every seed is searched individually before
    # expanding any one subject, so the person, Oyo and APC are all represented.
    for seed in SEEDS:
        q = normalize_term(seed)
        if q.lower() not in seen:
            seen.add(q.lower())
            queries.append(q)
    per_seed = max(1, (MAX_QUERIES - len(queries)) // max(1, len(SEEDS)))
    for expansion_index in range(per_seed):
        for seed in SEEDS:
            if expansion_index >= len(EXPANSION_TERMS):
                continue
            q = normalize_term(seed + " " + EXPANSION_TERMS[expansion_index])
            if q.lower() not in seen:
                seen.add(q.lower())
                queries.append(q)
    queries = queries[:MAX_QUERIES]
    discovered = set(queries)
    all_results = {}
    for query in queries:
        print(f"[SEARCH] {query}")
        for searcher in (bing_search, duckduckgo_search):
            try:
                results, related = searcher(driver, query)
                for result in results:
                    key = result["url"]
                    if key not in all_results:
                        all_results[key] = result
                    else:
                        all_results[key]["query"] += " | " + query
                for phrase in related:
                    phrase = normalize_term(phrase)
                    if is_relevant_term(phrase) and phrase.lower() not in {x.lower() for x in discovered} and len(discovered) < MAX_QUERIES + 30:
                        discovered.add(phrase)
            except (TimeoutException, WebDriverException) as exc:
                print(f"[SEARCH SKIP] {query}: {type(exc).__name__}")
        time.sleep(DELAY)
    # Turn a bounded selection of genuinely discovered related phrases into
    # second-pass searches; cap expansion to prevent runaway crawling.
    followups = sorted(discovered - {q for q in queries}, key=lambda value: (len(value), value))[:12]
    for query in followups:
        print(f"[RELATED SEARCH] {query}")
        for searcher in (bing_search, duckduckgo_search):
            try:
                results, related = searcher(driver, query)
                for result in results:
                    key = result["url"]
                    if key not in all_results:
                        all_results[key] = result
                    else:
                        existing = all_results[key].get("query", "")
                        all_results[key]["query"] = existing + " | " + query
                for phrase in related:
                    phrase = normalize_term(phrase)
                    if is_relevant_term(phrase) and len(discovered) < MAX_QUERIES + 30:
                        discovered.add(phrase)
            except (TimeoutException, WebDriverException) as exc:
                print(f"[RELATED SEARCH SKIP] {query}: {type(exc).__name__}")
        time.sleep(DELAY)
    return list(all_results.values()), discovered

def post_batch(payload):
    import urllib.error
    import urllib.request
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        API_BASE + "/v1/admin/monitoring/research/import",
        data=data,
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + ADMIN_TOKEN},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Research ingest failed with HTTP {exc.code}") from None

def main():
    if not API_BASE or not ADMIN_TOKEN:
        raise SystemExit("CAMPTECH_API_BASE_URL and CAMPTECH_ADMIN_API_TOKEN are required.")
    driver = make_driver()
    collected, discovered = [], set()
    seen_urls = set()
    try:
        results, discovered = discover_queries(driver)
        for result in results:
            if result["url"] in seen_urls:
                continue
            seen_urls.add(result["url"])
            if len(collected) >= MAX_PAGES:
                break
            print(f"[COLLECT] {result['url']}")
            item = extract_page(driver, result)
            if item:
                collected.append(item)
        now = datetime.now(timezone.utc).isoformat()
        (OUT / "research-documents.json").write_text(json.dumps(collected, ensure_ascii=False, indent=2), encoding="utf-8")
        (OUT / "discovered-terms.json").write_text(json.dumps(sorted(discovered), ensure_ascii=False, indent=2), encoding="utf-8")
        imported = 0
        terms = [{"term": term, "parent": "web-search-discovery", "method": "related-search-or-seed"} for term in sorted(discovered)]
        post_batch({"documents": [], "terms": terms})
        for offset in range(0, len(collected), 5):
            batch = collected[offset:offset+5]
            result = post_batch({"documents": batch, "terms": []})
            imported += int(result.get("insertedDocuments", 0))
        print(json.dumps({"discoveredTerms": len(discovered), "pagesCollected": len(collected), "newRecordsImported": imported, "completedAt": now}, indent=2))
    finally:
        driver.quit()

if __name__ == "__main__":
    main()
