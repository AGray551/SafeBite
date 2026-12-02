import asyncio
import json
from datetime import datetime
from playwright.async_api import async_playwright

DINING_LOCATIONS = [
    {"name": "Center Court", "slug": "center-court"},
    {"name": "On The Green", "slug": "on-the-green"},
    {"name": "MarketPointe", "slug": "marketpointe"},
    {"name": "Stadium View Cafe", "slug": "stadium-view-cafe"}
]

MEAL_PERIODS = ["Breakfast", "Lunch", "Dinner"]

async def scrape_all_menus():
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=False,
            args=["--disable-blink-features=AutomationControlled"]
        )
        context = await browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            viewport={"width": 1280, "height": 800}
        )
        page = await context.new_page()

        host = "ucdining" + "." + "sodexomyway" + "." + "com"
        output = {
            "scraped_at": datetime.now().isoformat(),
            "menu_date": datetime.now().strftime("%Y-%m-%d"),
            "locations": []
        }

        for loc in DINING_LOCATIONS:
            target_url = f"https://{host}/en-us/locations/{loc['slug']}"
            print(f"\nScraping {loc['name']} ({target_url})...")
            await page.goto(target_url, wait_until="domcontentloaded")
            await page.wait_for_timeout(5000)

            # Automatically dismiss the OneTrust cookie banner if it pops up
            try:
                accept_btn = page.locator("#onetrust-accept-btn-handler, button:has-text('Accept All'), button:has-text('Accept Cookies')")
                if await accept_btn.count() > 0:
                    await accept_btn.first.click(timeout=3000)
                    print("  Dismissed cookie banner.")
                    await page.wait_for_timeout(2000)
            except Exception:
                pass

            location_entry = {
                "location_name": loc["name"],
                "url": target_url,
                "meals": {}
            }
            seen_in_previous_tabs = set()

            for meal in MEAL_PERIODS:
                try:
                    meal_tab = page.get_by_role("tab", name=meal, exact=False)
                    if await meal_tab.count() == 0:
                        meal_tab = page.get_by_text(meal, exact=True)
                    if await meal_tab.count() > 0:
                        await meal_tab.first.click()
                        await page.wait_for_timeout(3000)
                except Exception:
                    pass

                raw_items = await page.evaluate("""() => {
                    const DIETARY_KEYWORDS = new Set(['vegan', 'vegetarian', 'plantbased', 'mindful', 'halal', 'kosher', 'gluten-free']);
                    const extracted = [];
                    const itemNodes = document.querySelectorAll('[class*="menu-item"], [class*="MenuItem"], tr, li');

                    itemNodes.forEach(node => {
                        const text = node.innerText ? node.innerText.trim() : '';
                        if (!text || text.length < 3 || text.length > 350) return;

                        const calMatch = text.match(/(\\d{1,4})\\s*(?:cal|kcal|calories)/i);
                        if (!calMatch) return;

                        const lines = text.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean);
                        const itemName = lines[0];
                        const calories = parseInt(calMatch[1], 10);

                        const allergens = new Set();
                        const dietary = new Set();

                        node.querySelectorAll('img[alt], [aria-label], [title], [class*="allergen"], [class*="dietary"]').forEach(el => {
                            const rawLabel = el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText;
                            if (!rawLabel) return;
                            const clean = rawLabel.trim();
                            const lower = clean.toLowerCase();

                            if (lower.startsWith('select ') || clean.length <= 1 || clean.length >= 35) return;

                            if (DIETARY_KEYWORDS.has(lower)) {
                                dietary.add(lower);
                            } else {
                                allergens.add(lower);
                            }
                        });

                        if (!extracted.some(e => e.item_name === itemName && e.calories === calories)) {
                            extracted.push({
                                item_name: itemName,
                                calories: calories,
                                allergens: Array.from(allergens).sort(),
                                dietary_tags: Array.from(dietary).sort()
                            });
                        }
                    });
                    return extracted;
                }""")

                unique_items = []
                for item in raw_items:
                    key = (item["item_name"], item["calories"])
                    if key not in seen_in_previous_tabs:
                        seen_in_previous_tabs.add(key)
                        unique_items.append(item)

                location_entry["meals"][meal] = unique_items
                print(f"  {meal}: {len(unique_items)} items")

            output["locations"].append(location_entry)

        with open("uc_daily_menus_clean.json", "w", encoding="utf-8") as f:
            json.dump(output, f, indent=4)

        print("\nDone! Saved clean menu data to uc_daily_menus_clean.json")
        await browser.close()

if __name__ == "__main__":
    asyncio.run(scrape_all_menus())
