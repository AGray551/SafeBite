import asyncio
import json
from datetime import datetime
from playwright.async_api import async_playwright

CATEGORIES = [
    {"category": "Resident Dining", "path": "/en-us/categories/resident-dining"},
    {"category": "Retail Dining", "path": "/en-us/categories/retail-dining"},
    {"category": "Cafes", "path": "/en-us/categories/cafes"}
]

MEAL_PERIODS = ["Breakfast", "Lunch", "Dinner"]

async def scrape_all_campus_dining():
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
        discovered_locations = []

        # Step 1: Discover all locations across Resident Dining, Retail Dining, and Cafes
        for cat in CATEGORIES:
            cat_url = f"https://{host}{cat['path']}"
            print(f"Discovering {cat['category']} locations from {cat_url}...")
            await page.goto(cat_url, wait_until="domcontentloaded")
            await page.wait_for_timeout(4000)

            # Dismiss cookie banner on first page load
            try:
                accept_btn = page.locator("#onetrust-accept-btn-handler, button:has-text('Accept All'), button:has-text('Accept Cookies')")
                if await accept_btn.count() > 0:
                    await accept_btn.first.click(timeout=3000)
                    await page.wait_for_timeout(1500)
            except Exception:
                pass

            locs = await page.evaluate("""(categoryName) => {
                const results = [];
                const lines = document.body.innerText.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean);

                for (let i = 0; i < lines.length; i++) {
                    if (lines[i] === 'OPEN' || lines[i] === 'CLOSED') {
                        const status = lines[i];
                        const name = lines[i + 1] || '';
                        const building = lines[i + 2] || '';
                        const slug = name.toLowerCase()
                            .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/(^-|-$)/g, '');

                        if (name && !results.some(r => r.location_name === name)) {
                            results.push({
                                location_name: name,
                                category: categoryName,
                                building: building,
                                is_open: status === 'OPEN',
                                status: status,
                                slug: slug
                            });
                        }
                    }
                }
                return results;
            }""", cat["category"])

            for loc in locs:
                if not any(d["location_name"] == loc["location_name"] for d in discovered_locations):
                    discovered_locations.append(loc)

        print(f"\nDiscovered {len(discovered_locations)} total locations across campus.")

        output = {
            "scraped_at": datetime.now().isoformat(),
            "menu_date": datetime.now().strftime("%Y-%m-%d"),
            "locations": []
        }

        # Step 2: Visit each location page and scrape its menu items
        for loc in discovered_locations:
            target_url = f"https://{host}/en-us/locations/{loc['slug']}"
            print(f"\nScraping [{loc['category']}] {loc['location_name']} ({target_url})...")
            await page.goto(target_url, wait_until="domcontentloaded")
            await page.wait_for_timeout(4000)

            location_entry = {
                "location_name": loc["location_name"],
                "category": loc["category"],
                "building": loc["building"],
                "is_open": loc["is_open"],
                "status": loc["status"],
                "url": target_url,
                "meals": {}
            }
            seen_items = set()
            found_any_meal_tab = False

            for meal in MEAL_PERIODS:
                meal_tab = page.get_by_role("tab", name=meal, exact=False)
                if await meal_tab.count() == 0:
                    meal_tab = page.get_by_text(meal, exact=True)

                if await meal_tab.count() > 0:
                    found_any_meal_tab = True
                    try:
                        await meal_tab.first.click()
                        await page.wait_for_timeout(2500)
                    except Exception:
                        pass

                    items = await extract_menu_items(page)
                    unique_items = []
                    for item in items:
                        key = (item["item_name"], item["calories"])
                        if key not in seen_items:
                            seen_items.add(key)
                            unique_items.append(item)

                    location_entry["meals"][meal] = unique_items
                    print(f"  {meal}: {len(unique_items)} items")

            # Retail spots and cafes often have a single "All Day" menu without Breakfast/Lunch/Dinner tabs
            if not found_any_meal_tab:
                all_day_items = await extract_menu_items(page)
                location_entry["meals"]["All Day"] = all_day_items
                print(f"  All Day: {len(all_day_items)} items")

            output["locations"].append(location_entry)

        with open("uc_daily_menus_clean.json", "w", encoding="utf-8") as f:
            json.dump(output, f, indent=4)

        print("\nDone! Saved all campus menus and statuses to uc_daily_menus_clean.json")
        await browser.close()

async def extract_menu_items(page):
    return await page.evaluate("""() => {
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

if __name__ == "__main__":
    asyncio.run(scrape_all_campus_dining())
