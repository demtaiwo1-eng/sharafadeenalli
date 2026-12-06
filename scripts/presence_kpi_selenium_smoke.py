import os
import sys
import time
import urllib.request
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

print("CampTech dashboard Selenium check v2")

URL = os.environ.get(
    "CAMPTECH_DASHBOARD_URL",
    "https://demtaiwo1-eng.github.io/sharafadeenalli.github.io/"
)

# GitHub Pages may finish publishing slightly after the backend push.
for attempt in range(1, 41):
    try:
        with urllib.request.urlopen(URL, timeout=20) as response:
            html = response.read().decode("utf-8", "replace")
            if response.status == 200 and 'id="presence-kpi-title"' in html:
                break
    except Exception as exc:
        print("Waiting for dashboard publication:", str(exc))
    print("Waiting for GitHub Pages (attempt", attempt, "of 40)")
    time.sleep(15)
else:
    raise RuntimeError("Dashboard did not publish the expected KPI section within 10 minutes")

options = Options()
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1440,1000")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})

driver = webdriver.Chrome(options=options)
try:
    driver.set_page_load_timeout(60)
    driver.get(URL)
    wait = WebDriverWait(driver, 30)
    enter_button = wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, "[data-enter-dashboard]")))
    driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", enter_button)
    wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, "[data-enter-dashboard]"))).click()
    editorial_link = wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, '[data-view="editorial"]')))
    driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", editorial_link)
    wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, '[data-view="editorial"]'))).click()
    title = wait.until(EC.visibility_of_element_located((By.ID, "presence-kpi-title")))
    panel = driver.find_element(By.CSS_SELECTOR, ".presence-kpi-panel")
    panel_text = driver.execute_script(
        "return document.querySelector('.presence-kpi-panel').textContent"
    )

    assert "75% TARGET SCORE" in title.text, "KPI target heading is missing"
    assert "Automatic pass/fail checks" in panel_text, "Automatic evaluator controls are missing"
    workspace = driver.find_element(By.ID, "presence-kpi-workspace")
    assert workspace.get_attribute("hidden") is not None, "KPI workspace should start locked"
    run_button = driver.find_element(By.ID, "presence-editorial-generate")
    run_button_text = driver.execute_script("return arguments[0].textContent", run_button)
    assert "RUN PASS / FAIL" in run_button_text, "Automatic evaluator action is missing"
    assert "review queue" not in panel_text.lower(), "KPI still exposes a reviewer queue"
    assert "Submit evidence for human review" not in panel_text, "Manual reviewer submission remains visible"
    assert not driver.find_elements(By.ID, "presence-kpi-evidence-form"), "Manual evidence form remains visible"
    assert not driver.find_elements(By.CSS_SELECTOR, "[data-presence-review]"), "Reviewer controls remain visible"

    resources = driver.execute_script("return performance.getEntriesByType('resource').map(x => x.name)")
    assert any(name.endswith("/presence-kpi.js") for name in resources), "KPI dashboard JavaScript did not load"

    errors = [
        item["message"] for item in driver.get_log("browser")
        if item.get("level") == "SEVERE" and "presence-kpi.js" in item.get("message", "")
    ]
    assert not errors, "KPI JavaScript browser errors: " + " | ".join(errors)

    print("PASS: deployed CampTech dashboard loaded in Chromium")
    print("PASS: KPI target heading and automatic pass/fail action are visible")
    print("PASS: KPI workspace starts locked and has no human-review controls")
    print("PASS: presence-kpi.js loaded without browser errors")
    print("Dashboard:", driver.current_url)
except Exception as exc:
    print("FAIL:", str(exc), file=sys.stderr)
    raise
finally:
    driver.quit()
