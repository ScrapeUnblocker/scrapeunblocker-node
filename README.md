# ScrapeUnblocker Node.js client

Official Node.js / TypeScript client for the [ScrapeUnblocker](https://scrapeunblocker.com?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk) web scraping API.

Every request is fully JavaScript-rendered in a real browser and routed through premium proxies, so it bypasses Cloudflare, DataDome, PerimeterX, Akamai, Kasada and similar anti-bot systems - from one simple call. You are only billed for successful requests.

- **Highest success rate on the market** (95%+ on live production traffic)
- **Rendered HTML or parsed JSON** - no per-site parsers to maintain
- Zero runtime dependencies, fully typed, ESM + CommonJS

## Install

```bash
npm install scrapeunblocker
```

Requires Node.js 18+.

## Quickstart

```ts
import { ScrapeUnblockerClient } from "scrapeunblocker";

const su = new ScrapeUnblockerClient(); // reads SCRAPEUNBLOCKER_KEY, or { apiKey: "YOUR_API_KEY" }

// Rendered HTML for any URL
const html = await su.getPageSource("https://example.com");

// Structured JSON instead of HTML (products, listings, search results, ...)
const product = await su.getParsed("https://www.amazon.com/dp/B08N5WRWNW");
console.log(product.pageType); // "product"
console.log(product.data);
```

CommonJS works too:

```js
const { ScrapeUnblockerClient } = require("scrapeunblocker");
```

Get your API key at [app.scrapeunblocker.com](https://app.scrapeunblocker.com?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk). The free trial does not require a credit card.

## Authentication

Set an environment variable and the client picks it up:

```bash
export SCRAPEUNBLOCKER_KEY="YOUR_API_KEY"
```

```ts
const su = new ScrapeUnblockerClient(); // reads SCRAPEUNBLOCKER_KEY
```

## Fetch rendered HTML

```ts
const html = await su.getPageSource("https://www.nordstrom.com/browse/women/clothing/dresses", {
  proxyCountry: "US", // route through a specific country
  timeSleep: 3,       // wait extra seconds after load
});
```

## Markdown for LLMs

Get the rendered page as clean Markdown instead of HTML, ready for an LLM prompt, an agent or a RAG pipeline. Headings, lists, tables, absolute links and images with their alt text are kept; scripts, styles, navigation, footers and forms are dropped. Billed like an HTML call.

```ts
const md = await su.getMarkdown("https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html");
console.log(md); // "# A Light in the Attic\n\n£51.77\n..."

// Only the main content by default (no navigation, site header, footer or sidebars).
// Pass mainContentOnly: false to convert the whole page:
const full = await su.getMarkdown("https://example.com", { mainContentOnly: false });
```

`getMarkdown()` takes the same `proxyCountry`, `timeSleep`, `method` / `value` / `methodTimeout` and `steps` options as `getPageSource()`. More in the [Markdown guide](https://docs.scrapeunblocker.com/guides/markdown?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk).

## Browser steps

Drive the page in a real browser after it loads - click, type, scroll, or wait for content - by passing an ordered `steps` array. The client JSON-encodes it for you.

```ts
const html = await su.getPageSource("https://example.com/search", {
  steps: [
    { action: "wait_for", selector: "#search", timeout_ms: 5000 },
    { action: "type", selector: "input[name=q]", value: "wireless earbuds", clear: true },
    { action: "click", selector: "button[type=submit]" },
    { action: "wait_for_text", value: "results" },
    { action: "scroll", value: "bottom" },
  ],
});
```

Available actions:

| Action | Fields |
|---|---|
| `wait_for` | `selector`, `selector_type?` (`css` \| `xPath` \| `className` \| `tagName`, default `css`), `timeout_ms?` |
| `wait_for_text` | `value` (text), `timeout_ms?` |
| `wait` | `value` (ms) |
| `click` | `selector`, `selector_type?`, `timeout_ms?` |
| `type` | `selector`, `selector_type?`, `value` (text), `clear?`, `timeout_ms?` |
| `select` | `selector`, `selector_type?`, `value`, `timeout_ms?` |
| `press_key` | `value` (`Enter`, `Tab`, `Escape`, `Backspace`, `Delete`, `Space`, `ArrowUp`/`Down`/`Left`/`Right`, `Home`, `End`, `PageUp`, `PageDown`) |
| `scroll` | `value` (`"bottom"` or an integer pixel amount) |

A request with `steps` runs once and is **non-idempotent**. If a step fails, the call rejects with a `ValidationError` (HTTP 422) whose `body` is the JSON `{ error: "step_failed", step_index, action, reason, selector, html }`:

```ts
import { ValidationError } from "scrapeunblocker";

try {
  await su.getPageSource(url, { steps: [{ action: "click", selector: "#missing" }] });
} catch (err) {
  if (err instanceof ValidationError) {
    const detail = JSON.parse(err.body ?? "{}");
    console.log(detail.step_index, detail.reason); // 0 "selector not found"
  }
}
```

## List elements

Set `listElements: true` to get structured JSON - `{ url, count, elements }` - instead of HTML. The return type narrows automatically:

```ts
const { url, count, elements } = await su.getPageSource("https://example.com", {
  listElements: true,
  steps: [{ action: "wait_for", selector: ".card" }],
});
console.log(count, elements);
```

## Get parsed JSON

```ts
const result = await su.getParsed("https://www.walmart.com/ip/12345");
console.log(result.pageType); // e.g. "product"
console.log(result.data);     // the fields
console.log(result.dataExtracted); // false when nothing could be extracted; then result.html holds the page

// If a parse ever comes back wrong, force a fresh set of rules:
const fresh = await su.getParsed(url, { refreshRules: true, rulesHint: "price is missing" });
```

## Plugins

Ready-made scrapers for specific sites that return structured JSON. Each
method takes the plugin's main input as its first argument(s) and everything
else in one options object (camelCase keys); options you leave out are not
sent, so the API's own defaults apply. Every parameter is documented on the
[plugin pages](https://docs.scrapeunblocker.com/plugins/overview?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk).

```ts
const products = await su.targetSearch("coffee maker", { sort: "price_low", maxResults: 48 });
const milk = await su.woolworthsProduct("888137");                  // one product, with nutrition
const trends = await su.googleTrends(["coffee", "tea"], { geo: "US" }); // a list is sent comma-separated
const reviews = await su.trustpilotReviews("www.nike.com", { stars: [4, 5] });
const jobs = await su.careerSiteJobs("https://jobs.ashbyhq.com/ramp", { keyword: "engineer" });
```

<!-- plugin-methods:start -->
| Category | Methods |
| --- | --- |
| Travel | `skyscanner.flights`, `skyscanner.hotels`, `skyscanner.carhire`, `bookingHotels`, `bookingReviews`, `airbnbSearch`, `airbnbRoom`, `airbnbReviews`, `tripadvisorList`, `tripadvisorReviews` |
| Google | `googleLocal`, `googleImages`, `mapsPlaceDetails`, `mapsReviews`, `googleTrends`, `googleShopping`, `googleJobs`, `googleHotels`, `googleHotelsProperty`, `googleNews`, `googleAdsTransparency`, `googleAdsTransparencyAdvertisers`, `googleAiMode`, `googleLens` |
| AI | `gemini`, `chatgpt` |
| Search engines | `bingSearch`, `bingImages`, `duckduckgoSearch`, `yahooSearch`, `yahooImages`, `braveSearch`, `braveImages` |
| E-commerce | `amazonProduct`, `amazonSearch`, `amazonBestsellers`, `amazonReviews`, `amazonOffers`, `amazonSeller`, `walmartSearch`, `walmartProduct`, `targetSearch`, `targetCategory`, `targetProduct`, `bestbuySearch`, `bestbuyProduct`, `homedepotSearch`, `costcoSearch`, `costcoProduct`, `etsySearch`, `etsyProduct`, `sheinSearch`, `zalandoSearch`, `aliexpressSearch`, `aliexpressProduct`, `alibabaSearch`, `alibabaProduct`, `alibaba1688Search`, `alibaba1688Product`, `tiktokShopSearch`, `tiktokShopProduct`, `tiktokShopStore`, `oopbuySearch`, `smythsInventory`, `smythsDetails`, `smythsSearch`, `smythsCategory`, `wishSearch`, `wishProduct`, `taobaoSearch`, `taobaoProduct`, `flipkartSearch`, `flipkartProduct`, `lazadaSearch`, `lazadaProduct`, `allegroSearch`, `allegroProduct`, `falabellaSearch`, `falabellaProduct`, `magazineluizaSearch`, `magazineluizaProduct`, `mediamarktSearch`, `mediamarktProduct`, `cdiscountSearch`, `cdiscountProduct`, `idealoSearch`, `idealoOffers`, `rakutenSearch`, `rakutenProduct`, `indiamartSearch`, `indiamartProduct`, `bedbathandbeyondSearch`, `bedbathandbeyondProduct`, `petcoSearch`, `petcoProduct`, `neobitsProduct`, `lowesSearch`, `lowesProduct`, `menardsSearch`, `menardsProduct`, `graingerSearch`, `graingerProduct` |
| Classifieds & Resale | `ebayProduct`, `ebaySearch`, `vintedSearch`, `leboncoinSearch` |
| Groceries | `woolworthsSearch`, `woolworthsCategory`, `woolworthsSpecials`, `woolworthsProduct`, `colesSearch`, `colesCategory`, `colesSpecials`, `colesProduct`, `aldiAuSearch`, `aldiAuCategory`, `aldiAuSpecials`, `aldiAuProduct`, `krogerSearch`, `krogerProduct`, `instacartSearch`, `instacartProduct`, `publixSearch`, `publixProduct`, `bodegaaurreraSearch`, `bodegaaurreraProduct` |
| Real estate | `zillowSearch`, `zillowDetail`, `redfinSearch`, `redfinDetail`, `rightmoveSearch`, `idealistaSearch`, `idealistaDetail`, `immobilienscout24Search` |
| Vehicles | `mobileDe`, `autoscout24Search` |
| Jobs | `indeedJobs`, `glassdoorJobs`, `glassdoorReviews`, `glassdoorSalaries`, `naukriJobs`, `wellfoundJobs`, `wellfoundJob`, `wellfoundCompany`, `wellfoundCompanySearch`, `careerSiteJobs`, `upworkJobs` |
| Reviews & Companies | `trustpilotReviews`, `g2Reviews`, `g2Search`, `capterraReviews`, `capterraSearch`, `productHunt`, `crunchbaseCompany`, `crunchbaseSearch` |
| Local & Maps | `yelpSearch`, `yelpBusiness`, `yelpReviews`, `naverPlaceSearch`, `naverPlaceDetails` |
| Apps | `googlePlayApp`, `googlePlaySearch`, `appStoreApp`, `appStoreSearch`, `appStoreReviews` |
| Video & Music | `youtubeChannel`, `youtubeSearch`, `youtubeTranscript`, `spotifySearch`, `spotifyArtist`, `spotifyAlbum`, `spotifyTrack`, `spotifyPlaylist` |
| Sports | `sofascoreEvents`, `sofascoreMatch`, `sofascoreSearch`, `sofascoreTeam`, `sofascorePlayer`, `sofascoreTournament` |
| SEO & Ads | `similarwebOverview`, `ahrefs`, `semrushOverview`, `metaAdLibrary` |
<!-- plugin-methods:end -->

Any plugin endpoint can also be called by path, with parameters named as the
API names them (snake_case) - handy for an endpoint added after your SDK version:

```ts
const data = await su.plugin("/marketplace/target-search", { query: "tv", max_results: 24 });
```

## Google search (SERP)

```ts
const serp: any = await su.serp("web scraping api", { pagesToCheck: 2, proxyCountry: "US" });
for (const r of serp.organic) console.log(r.position, r.title, r.url, r.date, r.favicon, r.rating, r.sitelinks);
// The first page's other blocks (empty when Google shows none):
console.log(serp.peopleAlsoAsk, serp.relatedSearchLinks, serp.knowledgeGraph, serp.topStories, serp.videos);
console.log(serp.shortVideos, serp.images, serp.discussions, serp.relatedWebsites, serp.hotels);
console.log(serp.localResults, serp.shoppingResults, serp.sponsoredProducts, serp.spellingCorrection);
```

The first page's blocks: `peopleAlsoAsk`, `relatedSearches`,
`relatedSearchLinks`, `knowledgeGraph`, `topStories`, `videos` (with `views`),
`shortVideos`, `images` (`imageUrl` and the page's `url`), `discussions`
(social posts and forum threads), `localResults`, `relatedWebsites`, `hotels`,
`shoppingResults`, `sponsoredProducts` (shopping ads; `url` is `null` because
an ad links through Google's click tracker) and `spellingCorrection`. Every
block is read the same way whatever language the page is in.

`language` sets the language of the Google interface, as a language code:
`"de"`, `"fr"`, `"pt-BR"`, `"zh-TW"` (Google's `hl`); English when omitted.
Google ranks by it too, so `language: "de"` with `proxyCountry: "DE"` returns
what a German user sees (German Wikipedia, the brand's German accounts). The
response's `language` says which language was used; a value that is not a
language code throws `ValidationError` (422).

```ts
const de: any = await su.serp("adidas", { proxyCountry: "DE", language: "de" });
console.log(de.language, de.proxyCountry);
```

Google gives out a results page's real result links a few at a time, the last
ones up to about 40 seconds after the search. By default `serp()` returns
sooner, and a result whose link has not come yet has the site's home page as
its `url` (or a Google redirect link when Google shows no site). Pass
`fullUrls: true` to wait until (nearly) every result has its real URL: the call
then takes up to about 40 seconds longer and is billed the same. It also
follows the links of video, short video, discussion and related-website cards
to the real page.

```ts
const full: any = await su.serp("best hiking boots", { fullUrls: true });
```

## Google Local (Maps)

```ts
const local = await su.googleLocal("coffee shops in chicago", { proxyCountry: "US", gl: "us" });
for (const biz of (local as any).results) {
  console.log(biz.name, biz.rating, biz.reviews, biz.address);
}

// More businesses: up to 10 result pages (~20 each), merged without repeats
const more: any = await su.googleLocal("coffee shops in chicago", { proxyCountry: "US", pages: 3 });
console.log(more.results.length, more.pagesFetched);
```

`pages` takes 1-10 (default 1). Each page that returned new businesses is billed as one request; `pagesFetched` shows how many were, and a search can run out of results before `pages`.

## Google Images

```ts
const images = await su.googleImages("golden retriever puppy", { proxyCountry: "US", pages: 3 });
for (const img of (images as any).results) {
  console.log(img.imageUrl, img.sourceDomain, img.title);
}

// Only images Google found in the last day (for a daily scan of the same query)
const newImages = await su.googleImages("eiffel tower", { proxyCountry: "US", timeRange: "day" });
// Or a fixed window: dateFrom / dateTo (YYYY-MM-DD), each one optional
const october = await su.googleImages("eiffel tower", { dateFrom: "2026-10-01", dateTo: "2026-10-07" });
```

`timeRange` takes `hour`, `day`, `week`, `month` or `year` and cannot be combined with `dateFrom` / `dateTo`.

## Meta Ad Library

Look up an advertiser's ads in the Meta (Facebook) Ad Library as JSON:

```ts
const ads = await client.metaAdLibrary("Nike", { country: "US" });
```

Scope the search with `country`, `activeStatus`, `mediaType` and cap the result with `maxAds`. Omitted options fall back to the API's own defaults.

## Oopbuy product search

Search 1688, Taobao or Oopbuy official listings as JSON:

```ts
const goods = await su.oopbuySearch("wireless earbuds", {
  channel: "1688",     // "1688" (default), "taobao" or "official"
  page: 1,
  pageSize: 20,        // max 60
  sort: "best_selling", // "default", "price_asc", "price_desc" or "best_selling"
});
for (const item of (goods as any).results) {
  console.log(item.title, item.price, item.monthSold, item.url);
}
```

Oopbuy trademark-blocks brand keywords (e.g. "nike") at its own backend. Those come back as a successful `200` with `keywordRejected: true` and an empty `results` array - Oopbuy's own genuine response, not an error.

## Amazon

Product and search data as JSON, priced in the marketplace's own currency:

```ts
// One product by ASIN (or { url: "https://www.amazon.de/dp/B0BSHF7WHW" })
const product = await su.amazonProduct({ asin: "B0BSHF7WHW", marketplace: "amazon.com" });
console.log(product.title, product.price, product.currency, product.rating);

// Keyword search
const results = await su.amazonSearch("wireless headphones", { sort: "price_asc" });
for (const item of results.results) {
  console.log(item.title, item.price, item.currency, item.asin);
}
```

`proxyCountry` defaults to the marketplace's home country (`amazon.com` -> US, `amazon.de` -> DE), so prices come back in the right currency with no configuration.

## eBay search

Listings from any of the 19 regional eBay marketplaces as JSON:

```ts
const items = await su.ebaySearch("iphone 13", {
  marketplace: "ebay.com",
  condition: "used",
  sort: "newly_listed",
});

if (items.exactMatches) {
  for (const item of items.results) {
    console.log(item.title, item.price, item.currency, item.condition);
    console.log("  seller:", item.seller?.username, item.seller?.feedbackPercent);
  }
}
```

`exactMatches` is `false` when eBay found nothing for the keyword and answered with its own loosely-related suggestions instead, so check it before using the listings.

## Cookies and the serving proxy

```ts
const page = await su.getPageWithCookies("https://example.com");
console.log(page.html, page.cookies, page.proxy);
```

## Target status, final URL and headers

```ts
const page = await su.getPageWithHeaders("https://example.com");
console.log(page.statusCode, page.finalUrl);       // e.g. 200 "https://www.example.com/"
console.log(page.headers?.["content-type"]);       // response headers, lowercase names
console.log(page.headers?.["set-cookie"]);         // always a list of strings
console.log(page.requestHeaders?.["user-agent"]);  // the headers sent to the target
```

`statusCode` is the target's own status: a target's 401, 451 or 5xx page comes
back like any other page, with that status here (a 404 or 410 throws
`TargetNotFoundError`, see below). `statusCode`, `finalUrl`, `headers`,
`requestHeaders` and `proxy` are `null` when they could not be observed. Pass
`{ getCookies: true }` to get `page.cookies` as well.

## The page's own API calls (XHR/fetch)

Many sites render from a JSON API the page calls itself, and that API often
refuses direct requests. `getPageWithXhr()` renders the page in a real browser
and returns every XHR/fetch response whose URL contains the fragment you pass,
in the order the page received them. Add `steps` to make the page fire the
call (a search, "load more").

```ts
const page = await su.getPageWithXhr("https://quotes.toscrape.com/scroll", "/api/quotes", {
  steps: [{ action: "scroll", value: "bottom" }, { action: "wait", value: 1500 }],
});
for (const call of page.xhr) {
  if (call.status === 200) console.log(call.url, JSON.parse(call.body!).quotes[0].text);
}
```

Each call has `url`, `method`, `status`, `contentType`, `body` (text) and
`bodyOmitted` (why there is no body). Up to 20 responses and 10 MB of bodies;
`page.xhrTruncated` is `true` when more matched. When the site answers every
matching call with 403 or 429, the request fails like a block
and is not billed.

## Sticky sessions

Pass the same `session` id to keep a run of calls on one proxy IP, e.g. a
listing page and then its detail pages. Any id of 1-64 letters, digits, `_`,
`.` or `-` works (anything else throws `ValidationError`); a session is private
to your API key and expires after 10 minutes without calls. It combines with
every other option (`proxyCountry`, `steps`, `getCookies`, ...) on every page
method: `getPageSource`, `getMarkdown`, `getParsed`, `getPageWithCookies`,
`getPageWithHeaders`, `getPageWithXhr` and `screenshot`.

```ts
const first = await su.getPageWithCookies("https://example.com/search?q=shoes", { session: "run-42" });
const detail = await su.getPageWithCookies("https://example.com/item/1", { session: "run-42" });
if (detail.sessionChanged) console.log("answered through a new IP; the session now uses it");
```

When the session's IP cannot get the page, the call is answered through another
IP and the session moves to it. Up to 4 calls of a session run on its IP at
once; more parallel calls are answered through other IPs. A call with a
different `proxyCountry` than the session's gets a new IP in that country. In
each of these cases the result's `sessionChanged` is `true`. It is on the
results of `getParsed`, `getPageWithCookies`, `getPageWithHeaders`,
`getPageWithXhr` and `screenshot`; `getPageSource` and `getMarkdown` return the
page as a plain string, so they do not report it.

## Screenshots

`screenshot()` renders the page in a real browser (desktop window) and returns
an image of it, taken after the page loads and after your `steps`, so steps can
close a cookie banner or open a tab first.

```ts
const shot = await su.screenshot("https://books.toscrape.com/");
await shot.save("books.png");
console.log(shot.format, shot.width, shot.height); // "png" 1280 720

const page = await su.screenshot("https://en.wikipedia.org/wiki/Web_scraping", {
  fullPage: true, // the whole scrollable page, not just the window
  format: "jpeg", // "png" (default, lossless) or "jpeg" (smaller)
  steps: [{ action: "wait", value: 1000 }],
});
if (page.clipped) console.log("taller than 16,000 px, cut there");
```

The result has the image bytes on `data` (a `Uint8Array`), `contentType`,
`format` (`"png"` or `"jpeg"`), `width` and `height` in pixels, `clipped`,
`originStatus`, `sessionChanged` and `save(path)`. A PNG over 10 MB comes back
as a JPEG, so read `format` rather than assuming the one you asked for. It
takes `proxyCountry`, `steps` and `session` like the other page methods.

A screenshot is billed like an HTML call. A blocked page throws `BlockedError`
and a page whose screenshot could not be taken throws `ServerError` (HTTP 502);
neither is billed. When the target answers 404 or 410 itself, you still get the
image of its not-found page, with `originStatus` set to that status (billed),
instead of a `TargetNotFoundError`. The API gives a screenshot call up to 90
seconds, which the client's default `timeout` (180 s) covers; if you lowered
it, keep it above 120 s.

## Images

```ts
import { writeFile } from "node:fs/promises";
const bytes = await su.getImage("https://example.com/photo.jpg");
await writeFile("photo.jpg", bytes);
```

The bytes come back exactly as the image host serves them, in the original format (JPEG, PNG, WebP, AVIF, GIF, SVG, ...); nothing is re-encoded. Pass the image URL itself, not the page it sits on.

## Skyscanner plugins

Flights, hotels and car hire as JSON:

```ts
const locations = await su.skyscanner.flightLocations("London");

const flights = await su.skyscanner.flights({
  origin: "London", dest: "New York",
  depart_date: "2026-09-01", adults: 1, currency: "USD",
});

const hotels = await su.skyscanner.hotels({ destination: "Madrid", checkin: "2026-09-01", checkout: "2026-09-03" });
const cars = await su.skyscanner.carhire({ pickup: "Madrid", pickup_datetime: "2026-09-01T10:00", dropoff_datetime: "2026-09-03T10:00" });
```

## Error handling

Non-2xx responses reject with typed errors, all subclasses of `ScrapeUnblockerError`.

```ts
import {
  ScrapeUnblockerClient,
  BlockedError,
  PaymentRequiredError,
  RateLimitError,
  UpstreamOutageError,
} from "scrapeunblocker";

const su = new ScrapeUnblockerClient();
try {
  await su.getPageSource("https://example.com");
} catch (err) {
  if (err instanceof BlockedError) {
    // 403: the target blocked every bypass path (not billed)
  } else if (err instanceof PaymentRequiredError) {
    // 402: quota, credit limit, your budget limit, or a failed payment - fix billing
  } else if (err instanceof RateLimitError) {
    // 429: slow down
  } else if (err instanceof UpstreamOutageError) {
    // 503: the target site itself is down - retry later
  }
}
```

| Error | Status | Meaning |
|---|---|---|
| `InvalidRequestError` | 400 | Bad URL, unsupported scheme, or the API key header was not sent |
| `AuthenticationError` | 401 | Key not recognised - typo, stray whitespace, or a rotated key |
| `NoSubscriptionError` | 401 | Key is fine, but the account has no active plan |
| `PaymentRequiredError` | 402 | Billing block - base class for the four below |
| `QuotaExceededError` | 402 | The plan's requests for this period are used up |
| `CreditLimitExceededError` | 402 | Unpaid balance is past the account's credit limit |
| `BudgetExceededError` | 402 | The monthly budget limit you set in your profile was reached |
| `PaymentFailedError` | 402 | A card payment was declined three times |
| `BlockedError` | 403 | Blocked by bot protection on every path |
| `NotFoundError` | 404 | What you asked for does not exist - a plugin lookup found nothing |
| `TargetNotFoundError` | 404 / 410 | The target page itself does not exist; carries `originStatus`, `html`, `destinationUrl` (subclass of `NotFoundError`, billed) |
| `BrowserTimeoutError` | 408 | Our browser run timed out before the page was ready |
| `UnsupportedContentError` | 415 | The URL serves something other than HTML (`getPageSource`, `getMarkdown`) or other than an image (`getImage`) |
| `ValidationError` | 422 | Missing or wrong-typed parameter; `body` holds the `detail` array |
| `RateLimitError` | 429 | Too many requests |
| `UpstreamOutageError` | 503 | The target origin is down |
| `ServerError` | 5xx | Unexpected server error, including a 504 upstream timeout and a 502 when a page's screenshot could not be taken (not billed) |
| `ScrapeTimeoutError` | - | This client gave up locally before the API answered |
| `ConnectionError` | - | Could not reach the API |

### The target page does not exist (404 / 410)

When the site you scrape answers 404 or 410 itself, the API passes that status through with an `X-Origin-Status` header, and the client throws `TargetNotFoundError`. It is the target's final answer, so it is never retried, and it is billed like any delivered page. The not-found page is on `.html`:

```ts
import { ScrapeUnblockerClient, TargetNotFoundError } from "scrapeunblocker";

const su = new ScrapeUnblockerClient();
try {
  const html = await su.getPageSource("https://example.com/removed-listing");
} catch (err) {
  if (err instanceof TargetNotFoundError) {
    console.log(err.originStatus); // 404 or 410
    console.log(err.html);         // the target's own not-found page (can be empty)
  } else {
    throw err;
  }
}
```

`TargetNotFoundError` extends `NotFoundError`, so `instanceof NotFoundError` matches it too. A 404 without `X-Origin-Status` is the API's own and stays a plain `NotFoundError`.

With `getParsed()` the body is the parsed-data JSON (`{"data": {"page_type": "not_found", ...}}`), so `html` is `undefined` there; the raw JSON is on `.body`. With `getMarkdown()` the not-found page on `.html` is Markdown. With `getPageWithHeaders()` the not-found page is on `.html` and the full JSON, with the target's headers, on `.body`.

### No structured data on the page

When `getParsed()` renders the page but can extract no structured data from it, the API still answers 200: the result has `dataExtracted: false`, empty `data`, the API's explanation on `detail` and the rendered page on `html`. The call is billed like `getPageSource()`, since you get the page:

```ts
const page = await su.getParsed("https://example.com/some-page");
if (!page.dataExtracted) {
  console.log(page.detail); // the API's explanation
  const html = page.html;   // the rendered page - parse it yourself
}
```

`NoDataExtractedError` (for the 422 the API used to send here) is deprecated and no longer thrown; it stays exported so existing code compiles.

Transient failures (429, 502, 503, 504 and network errors) are retried automatically with exponential backoff. A 401 or 402 is never retried - it clears when the key or the billing state changes, not on another attempt. Neither is billed or counted against your quota, because the request is refused before anything is scraped.

### Billing errors (402)

The four billing blocks share a status code and differ only in their message, so the client throws a dedicated error for each:

```ts
import {
  BudgetExceededError,
  CreditLimitExceededError,
  PaymentFailedError,
  QuotaExceededError,
} from "scrapeunblocker";

try {
  await su.getPageSource("https://example.com");
} catch (err) {
  if (err instanceof QuotaExceededError) {
    // plan quota (plus any overage allowance) is used up for this period
  } else if (err instanceof CreditLimitExceededError) {
    // unpaid balance passed the account credit limit
  } else if (err instanceof BudgetExceededError) {
    // the monthly budget limit you set in your profile is reached
  } else if (err instanceof PaymentFailedError) {
    // card declined three times - update the payment method
  }
}
```

When more than one applies, the most serious wins: failed payment outranks credit limit, which outranks quota, which outranks your own budget limit. All four lift by themselves once the billing state changes - access returns within a minute or two, and the API key stays the same. One catch worth knowing: subscribing to a new plan does **not** clear `PaymentFailedError`, because the old unpaid invoice stays open until it is paid.

`BudgetExceededError` is the spending cap you chose yourself: the monthly budget limit in your [profile](https://app.scrapeunblocker.com/dashboard/profile), in EUR excluding VAT. Spend is checked about once a minute, so it can go slightly past the limit before the block applies. It lifts when the next billing period starts, or once you raise or remove the limit.

Full details for every status code: [docs.scrapeunblocker.com/errors](https://docs.scrapeunblocker.com/errors).

## Configuration

```ts
new ScrapeUnblockerClient({
  apiKey: undefined,   // or SCRAPEUNBLOCKER_KEY env var
  baseUrl: "https://api.scrapeunblocker.com",
  timeout: 180000,     // ms; protected pages can be slow
  maxRetries: 2,
  userAgent: undefined, // your app's product token, e.g. "my-app/1.2.0", sent after the SDK's
});
```

## Links

- Documentation: [docs.scrapeunblocker.com](https://docs.scrapeunblocker.com?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk)
- Website: [scrapeunblocker.com](https://scrapeunblocker.com?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk)
- Dashboard: [app.scrapeunblocker.com](https://app.scrapeunblocker.com?utm_source=npm&utm_medium=integration&utm_campaign=node-sdk)

## License

MIT
