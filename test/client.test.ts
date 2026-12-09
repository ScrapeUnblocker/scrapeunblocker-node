import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ScrapeUnblockerClient,
  APIError,
  AuthenticationError,
  BlockedError,
  BrowserTimeoutError,
  BudgetExceededError,
  CreditLimitExceededError,
  InvalidRequestError,
  NoDataExtractedError,
  NoSubscriptionError,
  NotFoundError,
  PaymentFailedError,
  PaymentRequiredError,
  QuotaExceededError,
  RateLimitError,
  ScrapeUnblockerError,
  ServerError,
  TargetNotFoundError,
  UnsupportedContentError,
  UpstreamOutageError,
  ValidationError,
} from "../src/index.js";

const BASE = "https://api.scrapeunblocker.com";

function mockFetch(...responses: Response[]) {
  const fn = vi.fn();
  for (const r of responses) fn.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", fn);
  return fn;
}

function client(opts = {}) {
  return new ScrapeUnblockerClient({ apiKey: "test-key", ...opts });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ScrapeUnblockerClient", () => {
  it("throws without an API key", () => {
    const prev = process.env.SCRAPEUNBLOCKER_KEY;
    delete process.env.SCRAPEUNBLOCKER_KEY;
    expect(() => new ScrapeUnblockerClient()).toThrow(/No API key/);
    if (prev) process.env.SCRAPEUNBLOCKER_KEY = prev;
  });

  it("reads the API key from the environment", () => {
    process.env.SCRAPEUNBLOCKER_KEY = "from-env";
    expect(() => new ScrapeUnblockerClient()).not.toThrow();
    delete process.env.SCRAPEUNBLOCKER_KEY;
  });

  it("getPageSource returns HTML and sends the key + params", async () => {
    const fetchFn = mockFetch(new Response("<html>hi</html>", { status: 200 }));
    const html = await client().getPageSource("https://example.com", { proxyCountry: "US" });
    expect(html).toBe("<html>hi</html>");

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/getPageSource`);
    expect(url).toContain("url=https%3A%2F%2Fexample.com");
    expect(url).toContain("proxy_country=US");
    expect(init.method).toBe("POST");
    expect(init.headers["x-scrapeunblocker-key"]).toBe("test-key");
  });

  it("sends the SDK's User-Agent", async () => {
    const fetchFn = mockFetch(new Response("ok", { status: 200 }));
    await client().getPageSource("https://example.com");
    expect(fetchFn.mock.calls[0][1].headers["User-Agent"]).toMatch(/^scrapeunblocker-node\/\d+\.\d+\.\d+$/);
  });

  it("adds the app's userAgent token after the SDK's", async () => {
    const fetchFn = mockFetch(new Response("ok", { status: 200 }));
    await client({ userAgent: " my-app/1.2.0\r\nX-Evil: 1 " }).getPageSource("https://example.com");
    expect(fetchFn.mock.calls[0][1].headers["User-Agent"]).toMatch(
      /^scrapeunblocker-node\/\d+\.\d+\.\d+ my-app\/1\.2\.0 X-Evil: 1$/,
    );
  });

  it("omits undefined params", async () => {
    const fetchFn = mockFetch(new Response("ok", { status: 200 }));
    await client().getPageSource("https://example.com");
    const [url] = fetchFn.mock.calls[0];
    expect(url).not.toContain("proxy_country");
    expect(url).not.toContain("time_sleep");
  });

  it("JSON-encodes browser steps into the steps query param", async () => {
    const fetchFn = mockFetch(new Response("<html>done</html>", { status: 200 }));
    const steps = [
      { action: "wait_for", selector: "#results", timeout_ms: 5000 },
      { action: "type", selector: "input[name=q]", value: "shoes", clear: true },
      { action: "click", selector: "button[type=submit]" },
      { action: "scroll", value: "bottom" },
      { action: "press_key", value: "Enter" },
    ] as const;
    const html = await client().getPageSource("https://example.com", { steps: [...steps] });
    expect(html).toBe("<html>done</html>");

    const [url] = fetchFn.mock.calls[0];
    const parsed = new URL(url as string);
    const raw = parsed.searchParams.get("steps");
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string)).toEqual(steps);
  });

  it("list_elements returns parsed JSON instead of HTML", async () => {
    const payload = { url: "https://example.com", count: 2, elements: [{ text: "a" }, { text: "b" }] };
    const fetchFn = mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const result = await client().getPageSource("https://example.com", { listElements: true });
    expect(result).toEqual(payload);
    expect(result.count).toBe(2);
    expect(result.elements).toHaveLength(2);

    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("list_elements=true");
  });

  it("surfaces a 422 step_failed as a ValidationError with the JSON body", async () => {
    const body = JSON.stringify({
      error: "step_failed",
      step_index: 1,
      action: "click",
      reason: "selector not found",
      selector: "#missing",
      html: "<html></html>",
    });
    mockFetch(new Response(body, { status: 422 }));
    const promise = client({ maxRetries: 0 }).getPageSource("https://example.com", {
      steps: [{ action: "click", selector: "#missing" }],
    });
    await expect(promise).rejects.toBeInstanceOf(ValidationError);
    await expect(promise).rejects.toMatchObject({ statusCode: 422 });
    await promise.catch((err: ValidationError) => {
      expect(JSON.parse(err.body as string).error).toBe("step_failed");
    });
  });

  const MARKDOWN = "# A Light in the Attic\n\n| Price | £51.77 |\n| --- | --- |\n";
  const markdownResponse = (status = 200, body = MARKDOWN, headers: Record<string, string> = {}) =>
    new Response(body, {
      status,
      headers: { "Content-Type": "text/markdown; charset=utf-8", ...headers },
    });

  it("getMarkdown sends markdown=true and returns the Markdown text", async () => {
    const fetchFn = mockFetch(markdownResponse());
    const out = await client().getMarkdown("https://example.com/book", { proxyCountry: "US" });
    expect(out).toBe(MARKDOWN);

    const [url, init] = fetchFn.mock.calls[0];
    const parsed = new URL(url as string);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(`${BASE}/getPageSource`);
    expect(parsed.searchParams.get("url")).toBe("https://example.com/book");
    expect(parsed.searchParams.get("markdown")).toBe("true");
    expect(parsed.searchParams.get("proxy_country")).toBe("US");
    // The API keeps only the main content by default, so true is never sent.
    expect(parsed.searchParams.has("main_content_only")).toBe(false);
    // The other response formats cannot be combined with markdown.
    for (const other of ["parsed_data", "get_cookies", "list_elements"]) {
      expect(parsed.searchParams.has(other)).toBe(false);
    }
    expect(init.method).toBe("POST");
    expect(init.headers["x-scrapeunblocker-key"]).toBe("test-key");
  });

  it("getMarkdown sends main_content_only=false only when it is false", async () => {
    const fetchFn = mockFetch(markdownResponse(), markdownResponse());
    await client().getMarkdown("https://example.com", { mainContentOnly: false });
    await client().getMarkdown("https://example.com", { mainContentOnly: true });
    const first = new URL(fetchFn.mock.calls[0][0] as string).searchParams;
    const second = new URL(fetchFn.mock.calls[1][0] as string).searchParams;
    expect(first.get("markdown")).toBe("true");
    expect(first.get("main_content_only")).toBe("false");
    expect(second.has("main_content_only")).toBe(false);
  });

  it("getMarkdown passes the render options and steps", async () => {
    const fetchFn = mockFetch(markdownResponse());
    const steps = [{ action: "click", selector: "#more" }] as const;
    await client().getMarkdown("https://example.com", {
      timeSleep: 2,
      method: "css",
      value: ".content",
      methodTimeout: 10,
      steps: [...steps],
    });
    const params = new URL(fetchFn.mock.calls[0][0] as string).searchParams;
    expect(params.get("time_sleep")).toBe("2");
    expect(params.get("method")).toBe("css");
    expect(params.get("value")).toBe(".content");
    expect(params.get("method_timeout")).toBe("10");
    expect(JSON.parse(params.get("steps") as string)).toEqual(steps);
  });

  it("getMarkdown throws TargetNotFoundError carrying the Markdown page", async () => {
    const fetchFn = mockFetch(markdownResponse(404, "# Not Found", { "X-Origin-Status": "404" }));
    const err = (await client()
      .getMarkdown("https://example.com/gone")
      .catch((e: unknown) => e)) as TargetNotFoundError;
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect(err.originStatus).toBe(404);
    expect(err.html).toBe("# Not Found");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("getParsed returns a ParsedPage", async () => {
    const payload = { data: { page_type: "product", source: "schema.org", data: { price: 10 } } };
    const fetchFn = mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const result = await client().getParsed("https://example.com/p/1", {
      refreshRules: true,
      rulesHint: "price missing",
    });
    expect(result.pageType).toBe("product");
    expect(result.data).toEqual({ price: 10 });
    expect(result.dataExtracted).toBe(true);
    expect(result.html).toBeUndefined();
    expect(result.detail).toBeUndefined();

    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("parsed_data=true");
    expect(url).toContain("refresh_rules=true");
    expect(url).toContain("rules_hint=price+missing");
  });

  it("serp targets /serpApi", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ organic: [] }), { status: 200 }));
    const out = await client().serp("hello world", { pagesToCheck: 2 });
    expect(out).toEqual({ organic: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/serpApi`);
    expect(url).toContain("keyword=hello");
    expect(url).toContain("pages_to_check=2");
    expect(url).not.toContain("full_urls");
    expect(url).not.toContain("language");
  });

  it("serp sends language only when set", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ organic: [], language: "de" }), { status: 200 }),
      new Response(JSON.stringify({ organic: [] }), { status: 200 }),
    );
    const out: any = await client().serp("hello world", { proxyCountry: "DE", language: "de" });
    await client().serp("hello world");
    expect(out.language).toBe("de");
    const first = new URL(fetchFn.mock.calls[0][0] as string);
    const second = new URL(fetchFn.mock.calls[1][0] as string);
    expect(first.searchParams.get("language")).toBe("de");
    expect(first.searchParams.get("proxy_country")).toBe("DE");
    expect(second.searchParams.has("language")).toBe(false);
  });

  it("serp sends full_urls only when fullUrls is true", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ organic: [] }), { status: 200 }),
      new Response(JSON.stringify({ organic: [] }), { status: 200 }),
    );
    await client().serp("hello world", { fullUrls: true });
    await client().serp("hello world", { fullUrls: false });
    const first = new URL(fetchFn.mock.calls[0][0] as string);
    const second = new URL(fetchFn.mock.calls[1][0] as string);
    expect(first.searchParams.get("full_urls")).toBe("true");
    expect(second.searchParams.has("full_urls")).toBe(false);
  });

  it("googleLocal targets /maps/google-local", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const out = await client().googleLocal("coffee shops in chicago", { proxyCountry: "US", gl: "us" });
    expect(out).toEqual({ results: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/maps/google-local`);
    expect(url).toContain("keyword=coffee");
    expect(url).toContain("proxy_country=US");
    expect(url).toContain("gl=us");
    expect(url).not.toContain("pages=");
  });

  it("googleLocal sends pages", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [], pagesFetched: 3 }), { status: 200 }));
    await client().googleLocal("coffee shops in chicago", { proxyCountry: "US", pages: 3 });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("pages=3");
    expect(url).toContain("proxy_country=US");
  });

  it("googleLens sends tab and fullUrls only when set", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ exactMatches: [], totalMatches: 0 }), { status: 200 }),
      new Response(JSON.stringify({ visualMatches: [] }), { status: 200 }),
    );
    await client().googleLens("https://example.com/photo.jpg", { tab: "exact", fullUrls: true });
    await client().googleLens("https://example.com/photo.jpg");
    const first = new URL(fetchFn.mock.calls[0][0] as string);
    const second = new URL(fetchFn.mock.calls[1][0] as string);
    expect(first.pathname).toBe("/images/google-lens");
    expect(first.searchParams.get("url")).toBe("https://example.com/photo.jpg");
    expect(first.searchParams.get("tab")).toBe("exact");
    expect(first.searchParams.get("full_urls")).toBe("true");
    expect(second.searchParams.has("tab")).toBe(false);
    expect(second.searchParams.has("full_urls")).toBe(false);
  });

  it("googleImages targets /images/google-search", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const out = await client().googleImages("golden retriever puppy", { proxyCountry: "US", gl: "us" });
    expect(out).toEqual({ results: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/images/google-search`);
    expect(url).toContain("q=golden");
    expect(url).toContain("proxy_country=US");
    expect(url).toContain("gl=us");
    expect(url).not.toContain("max_results=");
  });

  it("googleImages sends pages", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [], pagesFetched: 3 }), { status: 200 }));
    await client().googleImages("golden retriever puppy", { proxyCountry: "DE", pages: 3 });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("pages=3");
    expect(url).toContain("proxy_country=DE");
    expect(url).not.toContain("gl=");
  });

  it("googleImages maps timeRange to time_range", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    await client().googleImages("eiffel tower", { proxyCountry: "US", timeRange: "day" });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("time_range=day");
    expect(url).not.toContain("date_from=");
    expect(url).not.toContain("date_to=");
  });

  it("googleImages maps dateFrom/dateTo to date_from/date_to", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    await client().googleImages("eiffel tower", { dateFrom: "2026-10-01", dateTo: "2026-10-07" });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("date_from=2026-10-01");
    expect(url).toContain("date_to=2026-10-07");
    expect(url).not.toContain("time_range=");
  });

  it("metaAdLibrary targets /ads/meta-ad-library", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ ads: [] }), { status: 200 }));
    const out = await client().metaAdLibrary("Nike", {
      country: "US",
      activeStatus: "active",
      mediaType: "image",
      maxAds: 50,
    });
    expect(out).toEqual({ ads: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/ads/meta-ad-library`);
    expect(url).toContain("advertiser=Nike");
    expect(url).toContain("country=US");
    expect(url).toContain("active_status=active");
    expect(url).toContain("media_type=image");
    expect(url).toContain("max_ads=50");
  });

  it("oopbuySearch targets /goods/oopbuy-search", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const out = await client().oopbuySearch("wireless earbuds", {
      channel: "taobao",
      page: 2,
      pageSize: 40,
      sort: "price_asc",
      proxyCountry: "US",
    });
    expect(out).toEqual({ results: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/goods/oopbuy-search`);
    expect(url).toContain("keyword=wireless");
    expect(url).toContain("channel=taobao");
    expect(url).toContain("page=2");
    expect(url).toContain("page_size=40");
    expect(url).toContain("sort=price_asc");
    expect(url).toContain("proxy_country=US");
  });

  it("ebaySearch targets /marketplace/ebay-search", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ results: [], exactMatches: true }), { status: 200 }),
    );
    const out = await client().ebaySearch("iphone 13", {
      marketplace: "ebay.de",
      condition: "used",
      sort: "newly_listed",
      minPrice: 100,
      maxPrice: 300,
      pageSize: 120,
    });
    expect(out).toEqual({ results: [], exactMatches: true });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/marketplace/ebay-search`);
    expect(url).toContain("keyword=iphone");
    expect(url).toContain("marketplace=ebay.de");
    expect(url).toContain("condition=used");
    expect(url).toContain("sort=newly_listed");
    expect(url).toContain("min_price=100");
    expect(url).toContain("max_price=300");
    expect(url).toContain("page_size=120");
    // Unset optional filters must not be sent at all.
    expect(url).not.toContain("seller=");
    expect(url).not.toContain("free_shipping=");
  });

  it("amazonProduct targets /marketplace/amazon-product", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ asin: "B0BSHF7WHW", price: 49.99 }), { status: 200 }),
    );
    const out = await client().amazonProduct({ asin: "B0BSHF7WHW", marketplace: "amazon.com" });
    expect(out).toEqual({ asin: "B0BSHF7WHW", price: 49.99 });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/marketplace/amazon-product`);
    expect(url).toContain("asin=B0BSHF7WHW");
    expect(url).toContain("marketplace=amazon.com");
    // Unset optional params must not be sent at all.
    expect(url).not.toContain("url=");
    expect(url).not.toContain("proxy_country=");
  });

  it("amazonSearch targets /marketplace/amazon-search", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ results: [], resultsCollected: 0 }), { status: 200 }),
    );
    const out = await client().amazonSearch("wireless headphones", {
      marketplace: "amazon.de",
      sort: "price_asc",
      minPrice: 50,
      maxPrice: 200,
    });
    expect(out).toEqual({ results: [], resultsCollected: 0 });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain(`${BASE}/marketplace/amazon-search`);
    expect(url).toContain("keyword=wireless");
    expect(url).toContain("marketplace=amazon.de");
    expect(url).toContain("sort=price_asc");
    expect(url).toContain("min_price=50");
    expect(url).toContain("max_price=200");
  });

  it("getImage returns bytes", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    mockFetch(new Response(bytes, { status: 200 }));
    const data = await client().getImage("https://example.com/x.png");
    expect(Array.from(data)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("getImage throws TargetNotFoundError for a dead image", async () => {
    mockFetch(new Response(null, { status: 404, headers: { "X-Origin-Status": "404" } }));
    const err = await client().getImage("https://example.com/gone.jpg").catch((e) => e);
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect((err as TargetNotFoundError).originStatus).toBe(404);
  });

  it("getImage throws UnsupportedContentError for a page URL", async () => {
    mockFetch(new Response("The URL returned text/html, not an image.", { status: 415 }));
    const err = await client().getImage("https://example.com/product/1").catch((e) => e);
    expect(err).toBeInstanceOf(UnsupportedContentError);
  });

  it("skyscanner.flights posts to the plugin endpoint", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ itineraries: [] }), { status: 200 }));
    const out = await client().skyscanner.flights({ origin: "London", dest: "Paris" });
    expect(out).toEqual({ itineraries: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("/flights/skyscanner-quotes");
    expect(url).toContain("origin=London");
  });

  it("southwest.flights posts to the plugin endpoint", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify({ trips: [] }), { status: 200 }));
    const out = await client().southwest.flights({
      origin: "DAL",
      dest: "HOU",
      depart_date: "2026-10-20",
      return_date: "2026-10-27",
    });
    expect(out).toEqual({ trips: [] });
    const [url] = fetchFn.mock.calls[0];
    expect(url).toContain("/flights/southwest-quotes");
    expect(url).toContain("origin=DAL");
    expect(url).toContain("dest=HOU");
    expect(url).toContain("depart_date=2026-10-20");
    expect(url).toContain("return_date=2026-10-27");
  });

  it.each([
    [400, InvalidRequestError],
    [401, AuthenticationError],
    [402, PaymentRequiredError],
    [403, BlockedError],
    [404, NotFoundError],
    [408, BrowserTimeoutError],
    [415, UnsupportedContentError],
    [422, ValidationError],
    [429, RateLimitError],
    [503, UpstreamOutageError],
    [418, APIError],
  ])("maps HTTP %i to the right error", async (status, ErrorClass) => {
    mockFetch(new Response("nope", { status }));
    await expect(client({ maxRetries: 0 }).getPageSource("https://example.com")).rejects.toBeInstanceOf(
      ErrorClass,
    );
  });

  it.each([404, 410])("throws TargetNotFoundError when the target answers %i", async (status) => {
    const fetchFn = mockFetch(
      new Response("<html><h1>Not Found</h1></html>", {
        status,
        headers: {
          "X-Origin-Status": String(status),
          "X-Destination-URL": "https://example.com/gone",
        },
      }),
    );
    const err = await client()
      .getPageSource("https://example.com/gone")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect(err).toBeInstanceOf(NotFoundError);
    const target = err as TargetNotFoundError;
    expect(target.statusCode).toBe(status);
    expect(target.originStatus).toBe(status);
    expect(target.html).toBe("<html><h1>Not Found</h1></html>");
    expect(target.destinationUrl).toBe("https://example.com/gone");
    expect(target.message).toContain("billed");
    // Never retried: the target's answer will not change.
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("exposes the html of a target 404 fetched with cookies", async () => {
    const body = JSON.stringify({ html: "<html>gone</html>", cookies: [], proxy_address: "direct" });
    mockFetch(new Response(body, { status: 404, headers: { "X-Origin-Status": "404" } }));
    const err = (await client()
      .getPageWithCookies("https://example.com/gone")
      .catch((e: unknown) => e)) as TargetNotFoundError;
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect(err.html).toBe("<html>gone</html>");
    expect(err.body).toBe(body);
  });

  it("leaves html undefined on a target 404 fetched with parsedData", async () => {
    const body = JSON.stringify({ data: { page_type: "not_found", data: {} } });
    mockFetch(new Response(body, { status: 404, headers: { "X-Origin-Status": "404" } }));
    const err = (await client()
      .getParsed("https://example.com/gone")
      .catch((e: unknown) => e)) as TargetNotFoundError;
    expect(err).toBeInstanceOf(TargetNotFoundError);
    // The body is parsed-data JSON, not the target's page.
    expect(err.html).toBeUndefined();
    expect(err.body).toBe(body);
    expect(err.originStatus).toBe(404);
  });

  it("returns the page with dataExtracted false when parsedData finds nothing", async () => {
    const payload = {
      data: { page_type: "unknown", data: {} },
      data_extracted: false,
      detail:
        "The page was rendered, but no structured data could be extracted from it. " +
        "The rendered HTML is in `html`.",
      html: "<html><body>hello</body></html>",
    };
    const fetchFn = mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const result = await client().getParsed("https://example.com");
    expect(result.dataExtracted).toBe(false);
    expect(result.pageType).toBe("unknown");
    expect(result.data).toEqual({});
    expect(result.html).toBe("<html><body>hello</body></html>");
    expect(result.detail).toMatch(/^The page was rendered/);
    expect(result.raw).toEqual(payload);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("still maps a legacy 422 no_data_extracted to NoDataExtractedError", async () => {
    const body = JSON.stringify({
      error: "no_data_extracted",
      detail:
        "The page was rendered, but no structured data could be extracted from it. " +
        "Not billed. Call without parsed_data to get the HTML.",
    });
    const fetchFn = mockFetch(new Response(body, { status: 422 }));
    const err = (await client()
      .getParsed("https://example.com")
      .catch((e: unknown) => e)) as NoDataExtractedError;
    expect(err).toBeInstanceOf(NoDataExtractedError);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(422);
    expect(err.message).toContain("Not billed");
    expect(err.detail).toMatch(/^The page was rendered/);
    // Never retried: the same page yields the same result.
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("says not billed even when a legacy no_data_extracted has no detail", async () => {
    mockFetch(new Response(JSON.stringify({ error: "no_data_extracted" }), { status: 422 }));
    const err = (await client()
      .getParsed("https://example.com")
      .catch((e: unknown) => e)) as NoDataExtractedError;
    expect(err).toBeInstanceOf(NoDataExtractedError);
    expect(err.message).toContain("Not billed");
    expect(err.detail).toBeUndefined();
  });

  it("keeps a plain 422 a ValidationError", async () => {
    mockFetch(new Response(JSON.stringify({ detail: [{ loc: ["query", "url"] }] }), { status: 422 }));
    const err = await client()
      .getPageSource("https://example.com")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).not.toBeInstanceOf(NoDataExtractedError);
  });

  it("keeps an API 404 without X-Origin-Status a plain NotFoundError", async () => {
    mockFetch(new Response("nope", { status: 404 }));
    const err = await client()
      .getPageSource("https://example.com")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect(err).not.toBeInstanceOf(TargetNotFoundError);
  });

  it("still returns the page for a legacy 200 carrying X-Origin-Status", async () => {
    mockFetch(new Response("<html>gone</html>", { status: 200, headers: { "X-Origin-Status": "404" } }));
    await expect(client().getPageSource("https://example.com/gone")).resolves.toBe("<html>gone</html>");
  });

  it.each([
    ["Quota exceeded\n", QuotaExceededError],
    ["Credit limit exceeded\n", CreditLimitExceededError],
    ["User set budget exceeded\n", BudgetExceededError],
    ["USER SET BUDGET EXCEEDED", BudgetExceededError],
    ["Payment failed - update payment method\n", PaymentFailedError],
    ["something new we do not know yet", PaymentRequiredError],
  ])("maps the 402 body %j to the right error", async (body, ErrorClass) => {
    mockFetch(new Response(body, { status: 402 }));
    const promise = client({ maxRetries: 0 }).getPageSource("https://example.com");
    await expect(promise).rejects.toBeInstanceOf(ErrorClass);
    await expect(promise).rejects.toBeInstanceOf(PaymentRequiredError);
  });

  it.each([
    ["No valid subscription\n", NoSubscriptionError],
    ["Unauthorized\n", AuthenticationError],
  ])("maps the 401 body %j to the right error", async (body, ErrorClass) => {
    mockFetch(new Response(body, { status: 401 }));
    const promise = client({ maxRetries: 0 }).getPageSource("https://example.com");
    await expect(promise).rejects.toBeInstanceOf(ErrorClass);
    await expect(promise).rejects.toBeInstanceOf(AuthenticationError);
  });

  it.each([[401], [402]])(
    "does not retry HTTP %i - it clears on a key or billing change, not a retry",
    async (status) => {
      const fetchFn = mockFetch(new Response("Quota exceeded", { status }));
      await expect(
        client({ maxRetries: 3 }).getPageSource("https://example.com"),
      ).rejects.toBeInstanceOf(APIError);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    },
  );

  it("retries a 503 then succeeds", async () => {
    const fetchFn = mockFetch(
      new Response("outage", { status: 503 }),
      new Response("recovered", { status: 200 }),
    );
    const html = await client({ maxRetries: 2 }).getPageSource("https://example.com");
    expect(html).toBe("recovered");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it("tiktokProfile / tiktokVideo / tiktokHashtag target the TikTok plugin", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ username: "nasa", videos: [] }), { status: 200 }),
      new Response(JSON.stringify({ id: "7665075736742530317" }), { status: 200 }),
      new Response(JSON.stringify({ hashtag: "nasa", videos: [] }), { status: 200 }),
    );
    const c = client();
    const profile = await c.tiktokProfile("nasa", { maxVideos: 5, videoDetails: false });
    const video = await c.tiktokVideo("7665075736742530317", { includeTranscript: true, transcriptLanguage: "eng" });
    const tag = await c.tiktokHashtag("#nasa", { maxVideos: 0 });
    expect(profile).toEqual({ username: "nasa", videos: [] });
    expect(video).toEqual({ id: "7665075736742530317" });
    expect(tag).toEqual({ hashtag: "nasa", videos: [] });
    const [u1] = fetchFn.mock.calls[0];
    expect(u1).toContain(`${BASE}/social/tiktok-profile`);
    expect(u1).toContain("username=nasa");
    expect(u1).toContain("max_videos=5");
    expect(u1).toContain("video_details=false");
    const [u2] = fetchFn.mock.calls[1];
    expect(u2).toContain(`${BASE}/social/tiktok-video`);
    expect(u2).toContain("include_transcript=true");
    expect(u2).toContain("transcript_language=eng");
    const [u3] = fetchFn.mock.calls[2];
    expect(u3).toContain(`${BASE}/social/tiktok-hashtag`);
    expect(u3).toContain("hashtag=%23nasa");
    expect(u3).toContain("max_videos=0");
    expect(u3).not.toContain("video_details=");
  });

  it("tiktokSearch / tiktokComments target the TikTok plugin", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ query: "space", results: [] }), { status: 200 }),
      new Response(JSON.stringify({ videoId: "1", comments: [] }), { status: 200 }),
    );
    const c = client();
    expect(await c.tiktokSearch("space", { maxResults: 30, proxyCountry: "US" })).toEqual({ query: "space", results: [] });
    expect(await c.tiktokComments("7665075736742530317", { maxComments: 100 })).toEqual({ videoId: "1", comments: [] });
    const [u1] = fetchFn.mock.calls[0];
    expect(u1).toContain(`${BASE}/social/tiktok-search`);
    expect(u1).toContain("query=space");
    expect(u1).toContain("max_results=30");
    const [u2] = fetchFn.mock.calls[1];
    expect(u2).toContain(`${BASE}/social/tiktok-comments`);
    expect(u2).toContain("max_comments=100");
  });

  it("temuSearch / temuProduct are kept for compatibility", async () => {
    const fetchFn = mockFetch(
      new Response(JSON.stringify({ urls: [] }), { status: 200 }),
      new Response(JSON.stringify({ name: "Toy" }), { status: 200 }),
    );
    const c = client();
    const productUrl = "https://www.temu.com/xyz-g-601099512345678.html";
    expect(await c.temuSearch("kids toys", { limit: 10, sort: "best_selling" })).toEqual({ urls: [] });
    expect(await c.temuProduct(productUrl)).toEqual({ name: "Toy" });
    const [u1, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(u1).toBe(`${BASE}/goods/temu-search?keyword=kids+toys&limit=10&sort=best_selling`);
    const [u2] = fetchFn.mock.calls[1];
    expect(u2).toBe(`${BASE}/goods/temu-product?url=${encodeURIComponent(productUrl)}`);
  });

  it("getPageWithXhr returns the page's captured XHR/fetch calls", async () => {
    const payload = {
      html: "<html>results</html>",
      xhr: [
        { url: "https://api.example.com/v2/items?page=1", method: "GET", status: 200,
          content_type: "application/json", body: '{"items":[1,2]}' },
        { url: "https://api.example.com/v2/items?page=2", method: "GET", status: 403,
          content_type: null, body: null, body_omitted: "binary" },
      ],
      xhr_truncated: false,
      proxy: "us",
    };
    const fetchFn = mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const steps = [{ action: "click" as const, selector: "#more" }];
    const page = await client().getPageWithXhr("https://example.com/search", "/v2/items", {
      steps,
      proxyCountry: "us",
    });
    expect(page.html).toBe("<html>results</html>");
    expect(page.proxy).toBe("us");
    expect(page.xhrTruncated).toBe(false);
    expect(page.xhr).toHaveLength(2);
    expect(JSON.parse(page.xhr[0].body!)).toEqual({ items: [1, 2] });
    expect(page.xhr[0].contentType).toBe("application/json");
    expect(page.xhr[1].body).toBeUndefined();
    expect(page.xhr[1].bodyOmitted).toBe("binary");

    const params = new URL(fetchFn.mock.calls[0][0]).searchParams;
    expect(params.get("capture_xhr")).toBe("/v2/items");
    expect(JSON.parse(params.get("steps")!)).toEqual(steps);
    expect(params.has("get_cookies")).toBe(false);
  });

  const withHeaders = {
    html: "<!DOCTYPE html><html>hi</html>",
    status_code: 200,
    final_url: "https://www.example.com/",
    headers: {
      "content-type": "text/html",
      "set-cookie": ["a=1; Path=/", "b=2"],
      vary: "Accept, Cookie",
    },
    request_headers: { "user-agent": "Mozilla/5.0", accept: "text/html" },
    proxy: "us",
  };

  it("getPageWithHeaders returns the target's status, final URL and headers", async () => {
    const fetchFn = mockFetch(new Response(JSON.stringify(withHeaders), { status: 200 }));
    const page = await client().getPageWithHeaders("https://example.com");
    expect(page.html).toBe("<!DOCTYPE html><html>hi</html>");
    expect(page.statusCode).toBe(200);
    expect(page.finalUrl).toBe("https://www.example.com/");
    expect(page.headers?.["content-type"]).toBe("text/html");
    expect(page.headers?.["set-cookie"]).toEqual(["a=1; Path=/", "b=2"]);
    expect(page.headers?.vary).toBe("Accept, Cookie");
    expect(page.requestHeaders).toEqual({ "user-agent": "Mozilla/5.0", accept: "text/html" });
    expect(page.proxy).toBe("us");
    expect(page.cookies).toBeUndefined();
    expect(page.raw).toEqual(withHeaders);

    const [url, init] = fetchFn.mock.calls[0];
    expect(init.method).toBe("POST");
    const params = new URL(url).searchParams;
    expect([...params.keys()].sort()).toEqual(["get_headers", "url"]);
    expect(params.get("url")).toBe("https://example.com");
    expect(params.get("get_headers")).toBe("true");
  });

  it("getPageWithHeaders sends get_cookies and the render options when asked", async () => {
    const payload = { ...withHeaders, cookies: [{ name: "a", value: "1" }] };
    const fetchFn = mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const page = await client().getPageWithHeaders("https://example.com", {
      getCookies: true,
      proxyCountry: "US",
      timeSleep: 2,
    });
    expect(page.cookies).toEqual([{ name: "a", value: "1" }]);
    const params = new URL(fetchFn.mock.calls[0][0]).searchParams;
    expect(params.get("get_headers")).toBe("true");
    expect(params.get("get_cookies")).toBe("true");
    expect(params.get("proxy_country")).toBe("US");
    expect(params.get("time_sleep")).toBe("2");
  });

  it("getPageWithHeaders maps fields that could not be observed to null", async () => {
    const payload = {
      html: "<html>hi</html>",
      status_code: null,
      final_url: null,
      headers: null,
      request_headers: null,
      proxy: null,
    };
    mockFetch(new Response(JSON.stringify(payload), { status: 200 }));
    const page = await client().getPageWithHeaders("https://example.com");
    expect(page.html).toBe("<html>hi</html>");
    expect(page.statusCode).toBeNull();
    expect(page.finalUrl).toBeNull();
    expect(page.headers).toBeNull();
    expect(page.requestHeaders).toBeNull();
    expect(page.proxy).toBeNull();
  });

  it("getPageWithHeaders returns a target's own error page with its status", async () => {
    // A target's 5xx page is a delivered page: HTTP 200 from the API, the
    // target's status inside the JSON.
    mockFetch(new Response(JSON.stringify({ ...withHeaders, status_code: 503 }), { status: 200 }));
    const page = await client().getPageWithHeaders("https://example.com");
    expect(page.statusCode).toBe(503);
  });

  it("exposes the html of a target 404 fetched with headers", async () => {
    const body = JSON.stringify({ ...withHeaders, status_code: 404, html: "<html>gone</html>" });
    mockFetch(new Response(body, { status: 404, headers: { "X-Origin-Status": "404" } }));
    const err = (await client()
      .getPageWithHeaders("https://example.com/gone")
      .catch((e: unknown) => e)) as TargetNotFoundError;
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect(err.html).toBe("<html>gone</html>");
    expect(err.body).toBe(body);
    expect(JSON.parse(err.body!).headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2"]);
  });
});

describe("sticky sessions", () => {
  const jsonBody = JSON.stringify({ html: "<html>hi</html>", data: { page_type: "product", data: {} } });

  // Every method that calls /getPageSource, with the body its mock answers.
  const methods: [string, (c: ScrapeUnblockerClient, session?: string) => Promise<unknown>, string][] = [
    ["getPageSource", (c, session) => c.getPageSource("https://example.com", { session }), "<html>hi</html>"],
    ["getMarkdown", (c, session) => c.getMarkdown("https://example.com", { session }), "# hi"],
    ["getParsed", (c, session) => c.getParsed("https://example.com", { session }), jsonBody],
    ["getPageWithCookies", (c, session) => c.getPageWithCookies("https://example.com", { session }), jsonBody],
    ["getPageWithHeaders", (c, session) => c.getPageWithHeaders("https://example.com", { session }), jsonBody],
    ["getPageWithXhr", (c, session) => c.getPageWithXhr("https://example.com", "/api/", { session }), jsonBody],
  ];

  // The methods whose result object carries sessionChanged.
  const resultMethods = methods.filter(([name]) => name !== "getPageSource" && name !== "getMarkdown");

  it.each(methods)("%s sends session only when given", async (_name, call, body) => {
    const fetchFn = mockFetch(
      new Response(body, { status: 200 }),
      new Response(body, { status: 200 }),
    );
    const c = client();
    await call(c);
    await call(c, "cart_1.a-b");
    const without = new URL(fetchFn.mock.calls[0][0]).searchParams;
    const withSession = new URL(fetchFn.mock.calls[1][0]).searchParams;
    expect(without.has("session")).toBe(false);
    expect(withSession.get("session")).toBe("cart_1.a-b");
    expect(withSession.get("url")).toBe("https://example.com");
    expect(new URL(fetchFn.mock.calls[1][0]).pathname).toBe("/getPageSource");
  });

  it.each(resultMethods)("%s reads sessionChanged from X-Session-Changed", async (_name, call, body) => {
    mockFetch(
      new Response(body, { status: 200, headers: { "X-Session-Changed": "true" } }),
      new Response(body, { status: 200, headers: { "X-Session-Changed": "false" } }),
      new Response(body, { status: 200 }),
    );
    const c = client();
    const changed = (await call(c, "s1")) as { sessionChanged: boolean };
    const kept = (await call(c, "s1")) as { sessionChanged: boolean };
    const noHeader = (await call(c, "s1")) as { sessionChanged: boolean };
    expect(changed.sessionChanged).toBe(true);
    expect(kept.sessionChanged).toBe(false);
    expect(noHeader.sessionChanged).toBe(false);
  });

  it("maps an invalid session id (422) to ValidationError", async () => {
    mockFetch(
      new Response(JSON.stringify({ detail: [{ loc: ["query", "session"] }] }), { status: 422 }),
    );
    await expect(
      client().getPageSource("https://example.com", { session: "no spaces" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("screenshot", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

  function image(bytes: Uint8Array, headers: Record<string, string>, status = 200) {
    return new Response(bytes, { status, headers });
  }

  it("returns the PNG and its size, sending only screenshot=true by default", async () => {
    const fetchFn = mockFetch(
      image(PNG, {
        "Content-Type": "image/png",
        "X-Screenshot-Width": "1280",
        "X-Screenshot-Height": "720",
      }),
    );
    const shot = await client().screenshot("https://example.com");
    expect(Array.from(shot.data)).toEqual(Array.from(PNG));
    expect(shot.contentType).toBe("image/png");
    expect(shot.format).toBe("png");
    expect(shot.width).toBe(1280);
    expect(shot.height).toBe(720);
    expect(shot.clipped).toBe(false);
    expect(shot.originStatus).toBeNull();
    expect(shot.sessionChanged).toBe(false);

    const [url, init] = fetchFn.mock.calls[0];
    expect(init.method).toBe("POST");
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/getPageSource");
    expect([...parsed.searchParams.keys()].sort()).toEqual(["screenshot", "url"]);
    expect(parsed.searchParams.get("screenshot")).toBe("true");
    expect(parsed.searchParams.get("url")).toBe("https://example.com");
  });

  it("sends the full-page, format, country, steps and session options", async () => {
    const fetchFn = mockFetch(
      image(JPEG, {
        "Content-Type": "image/jpeg",
        "X-Screenshot-Width": "1280",
        "X-Screenshot-Height": "16000",
        "X-Screenshot-Clipped": "true",
        "X-Session-Changed": "true",
      }),
    );
    const steps = [
      { action: "click" as const, selector: "#accept-cookies" },
      { action: "wait" as const, value: 500 },
    ];
    const shot = await client().screenshot("https://example.com/long", {
      fullPage: true,
      format: "jpg",
      proxyCountry: "DE",
      steps,
      session: "shots-1",
    });
    expect(shot.format).toBe("jpeg");
    expect(shot.contentType).toBe("image/jpeg");
    expect(Array.from(shot.data)).toEqual(Array.from(JPEG));
    expect(shot.height).toBe(16000);
    expect(shot.clipped).toBe(true);
    expect(shot.sessionChanged).toBe(true);

    const params = new URL(fetchFn.mock.calls[0][0]).searchParams;
    expect(params.get("screenshot")).toBe("true");
    expect(params.get("screenshot_full_page")).toBe("true");
    expect(params.get("screenshot_format")).toBe("jpeg");
    expect(params.get("proxy_country")).toBe("DE");
    expect(JSON.parse(params.get("steps")!)).toEqual(steps);
    expect(params.get("session")).toBe("shots-1");
  });

  it("reads the format from Content-Type: a PNG over 10 MB comes back as a JPEG", async () => {
    mockFetch(image(JPEG, { "Content-Type": "image/jpeg" }));
    const shot = await client().screenshot("https://example.com", { fullPage: true });
    expect(shot.format).toBe("jpeg");
    expect(shot.width).toBeNull();
    expect(shot.height).toBeNull();
  });

  it("rejects an unknown format before calling the API", async () => {
    const fetchFn = mockFetch();
    await expect(
      client().screenshot("https://example.com", { format: "gif" as "png" }),
    ).rejects.toBeInstanceOf(ScrapeUnblockerError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([404, 410])("returns the target's own %i page as an image with originStatus", async (status) => {
    const fetchFn = mockFetch(
      image(PNG, { "Content-Type": "image/png", "X-Origin-Status": String(status) }, status),
    );
    const shot = await client().screenshot("https://example.com/gone");
    expect(shot.originStatus).toBe(status);
    expect(shot.format).toBe("png");
    expect(Array.from(shot.data)).toEqual(Array.from(PNG));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("keeps a 404 that is not an image an error", async () => {
    mockFetch(new Response("Not Found", { status: 404 }));
    await expect(client().screenshot("https://example.com")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("throws a 502 (no screenshot could be taken) as ServerError, not as image bytes", async () => {
    const body = "The page loaded, but its screenshot could not be taken. Not billed.";
    mockFetch(new Response(body, { status: 502, headers: { "Content-Type": "text/plain" } }));
    const err = await client({ maxRetries: 0 })
      .screenshot("https://example.com")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServerError);
    expect((err as ServerError).statusCode).toBe(502);
    expect((err as ServerError).body).toBe(body);
  });

  it("surfaces a 422 (bad params or a failed step) as ValidationError", async () => {
    const body = JSON.stringify({ error: "step_failed", step_index: 0, action: "click", reason: "selector not found" });
    mockFetch(new Response(body, { status: 422, headers: { "Content-Type": "application/json" } }));
    const err = await client()
      .screenshot("https://example.com", { steps: [{ action: "click", selector: "#missing" }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(JSON.parse((err as ValidationError).body!).error).toBe("step_failed");
  });

  it("maps a 403 to BlockedError", async () => {
    mockFetch(new Response("Blocked", { status: 403 }));
    await expect(client().screenshot("https://example.com")).rejects.toBeInstanceOf(BlockedError);
  });

  it("refuses a 200 that is not an image", async () => {
    mockFetch(new Response("<html>hi</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    await expect(client().screenshot("https://example.com")).rejects.toBeInstanceOf(ScrapeUnblockerError);
  });

  it("save() writes the image to a file", async () => {
    mockFetch(image(PNG, { "Content-Type": "image/png" }));
    const shot = await client().screenshot("https://example.com");
    const dir = await mkdtemp(join(tmpdir(), "su-shot-"));
    try {
      const path = join(dir, "page.png");
      await shot.save(path);
      expect(Array.from(await readFile(path))).toEqual(Array.from(PNG));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
