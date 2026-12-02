import asyncio
import json
from playwright.async_api import async_playwright

async def scrape_all_uc_locations():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False)
        context = await browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        )
        page = await context.new_page()

        # "/en-us/locations/" lists every dining location on campus (dining halls, retail, cafes, c-stores)
        host = "ucdining" + "." + "sodexomyway" + "." + "com"
        target_url = f"https://{host}/en-us/locations/"
        
        print("Opening:", target_url)
        await page.goto(target_url, wait_until="domcontentloaded")
        await page.wait_for_timeout(4000)

        # Extract every location block cleanly using browser-side JavaScript
        locations = await page.evaluate("""() => {
            const results = [];
            // Find all text blocks that contain a status badge
            const lines = document.body.innerText.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean);
            
            for (let i = 0; i < lines.length; i++) {
                if (lines[i] === 'OPEN' || lines[i] === 'CLOSED') {
                    const status = lines[i];
                    const name = lines[i + 1] || '';
                    const building = lines[i + 2] || '';
                    // Build the standard Sodexo slug URL from the location name
                    const slug = name.toLowerCase()
                        .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/(^-|-$)/g, '');
                    
                    if (name && !results.some(r => r.name === name)) {
                        results.push({
                            name: name,
                            building: building,
                            is_open: status === 'OPEN',
                            status: status,
                            url: `https://sodexomyway.com{slug}`
                        });
                    }
                }
            }
            return results;
        }""")

        with open("uc_all_locations.json", "w", encoding="utf-8") as f:
            json.dump(locations, f, indent=4)

        print(f"Success! Captured {len(locations)} campus dining locations in uc_all_locations.json")
        await browser.close()

if __name__ == "__main__":
    asyncio.run(scrape_all_uc_locations())
