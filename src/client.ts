import {
  errorForStatus,
  ConnectionError,
  ScrapeTimeoutError,
  ScrapeUnblockerError,
} from "./errors.js";
import { PluginMethods, type PluginParams } from "./plugins.js";
import type {
  ClientOptions,
  PageOptions,
  MarkdownOptions,
  ParsedOptions,
  ParsedPage,
  PageResult,
  PageHeaders,
  PageHeadersOptions,
  CapturedPage,
  XhrCaptureOptions,
  Screenshot,
  ScreenshotFormat,
  ScreenshotOptions,
  SerpOptions,
  GoogleLocalOptions,
  GoogleImagesOptions,
  MetaAdLibraryOptions,
  OopbuySearchOptions,
  EbaySearchOptions,
  AmazonProductOptions,
  AmazonSearchOptions,
  ListElementsResult,
  TikTokProfileOptions,
  TikTokVideoOptions,
  TikTokHashtagOptions,
  TikTokSearchOptions,
  TikTokCommentsOptions,
  TemuSearchOptions,
} from "./types.js";

const DEFAULT_BASE_URL = "https://api.scrapeunblocker.com";
const DEFAULT_TIMEOUT = 180_000;
const DEFAULT_MAX_RETRIES = 2;
const API_KEY_HEADER = "x-scrapeunblocker-key";
const RETRYABLE = new Set([429, 502, 503, 504]);
const VERSION = "0.27.0";

type Params = PluginParams;

function buildQuery(params: Params): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    // A list is a repeated parameter (stars=4&stars=5), as the API reads it.
    for (const item of Array.isArray(value) ? value : [value]) {
      q.append(key, String(item));
    }
  }
  return q.toString();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * True when the API answered a `session` call through a different IP than the
 * session's (the `X-Session-Changed: true` response header).
 */
function isSessionChanged(response: Response): boolean {
  return (response.headers.get("x-session-changed") ?? "").trim().toLowerCase() === "true";
}

/** The `screenshot_format` values the API takes; "jpg" is read as "jpeg". */
const SCREENSHOT_FORMATS: Record<string, ScreenshotFormat> = { png: "png", jpeg: "jpeg", jpg: "jpeg" };

/** The screenshot format asked for, checked before the call is sent. */
function screenshotFormat(format: string | undefined): ScreenshotFormat {
  const asked = SCREENSHOT_FORMATS[(format ?? "png").trim().toLowerCase()];
  if (!asked) {
    throw new ScrapeUnblockerError(
      `Screenshot format must be "png" or "jpeg" (or "jpg"), not ${JSON.stringify(format)}.`,
    );
  }
  return asked;
}

/** The format of an image response, from its Content-Type; undefined when it is not PNG or JPEG. */
function imageFormat(contentType: string): ScreenshotFormat | undefined {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type === "image/png") return "png";
  if (type === "image/jpeg" || type === "image/jpg") return "jpeg";
  return undefined;
}

/** A whole-number response header, or null when it is missing or not a number. */
function headerInt(response: Response, name: string): number | null {
  const raw = (response.headers.get(name) ?? "").trim();
  return /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

/**
 * True for the target's own 404/410 page delivered as an image (a screenshot
 * of its not-found page, marked with `X-Origin-Status`): a result, not an error.
 */
function isOriginImage(response: Response): boolean {
  return (
    (response.status === 404 || response.status === 410) &&
    response.headers.has("x-origin-status") &&
    (response.headers.get("content-type") ?? "").trim().toLowerCase().startsWith("image/")
  );
}

/** True for a plain JSON object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Skyscanner plugin endpoints (flights, hotels, car hire). Each method takes
 * the plugin's parameters and returns the parsed JSON payload.
 */
class SkyscannerNamespace {
  constructor(private readonly client: ScrapeUnblockerClient) {}

  flightLocations(q: string, params: Params = {}): Promise<unknown> {
    return this.client.postJson("/flights/skyscanner-locations", { q, ...params });
  }
  flights(params: Params = {}): Promise<unknown> {
    return this.client.postJson("/flights/skyscanner-quotes", params);
  }
  hotelLocations(q: string, params: Params = {}): Promise<unknown> {
    return this.client.postJson("/hotels/skyscanner-locations", { q, ...params });
  }
  hotels(params: Params = {}): Promise<unknown> {
    return this.client.postJson("/hotels/skyscanner-quotes", params);
  }
  carhireLocations(q: string, params: Params = {}): Promise<unknown> {
    return this.client.postJson("/carhire/skyscanner-locations", { q, ...params });
  }
  carhire(params: Params = {}): Promise<unknown> {
    return this.client.postJson("/carhire/skyscanner-quotes", params);
  }
}

/**
 * Southwest Airlines plugin endpoint. Returns the raw booking/shopping JSON for
 * a route, taking the plugin's query parameters (origin, dest, depart_date, ...).
 */
class SouthwestNamespace {
  constructor(private readonly client: ScrapeUnblockerClient) {}

  flights(params: Params = {}): Promise<unknown> {
    return this.client.postJson("/flights/southwest-quotes", params);
  }
}

/**
 * Client for the ScrapeUnblocker API.
 *
 * @example
 * ```ts
 * import { ScrapeUnblockerClient } from "scrapeunblocker";
 * const su = new ScrapeUnblockerClient({ apiKey: "YOUR_API_KEY" });
 * const html = await su.getPageSource("https://example.com");
 * ```
 */

/** The User-Agent: the SDK's token, then the app's own when it gives one (control characters,
 * which would break the header, are turned into spaces). */
function userAgentFor(appToken: string | undefined): string {
  const own = `scrapeunblocker-node/${VERSION}`;
  const app = (appToken ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return app ? `${own} ${app}` : own;
}

export class ScrapeUnblockerClient extends PluginMethods {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeout: number;
  private readonly maxRetries: number;
  private readonly userAgent: string;

  /** Skyscanner plugin endpoints (flights, hotels, car hire). */
  readonly skyscanner: SkyscannerNamespace;

  /** Southwest Airlines plugin endpoint (flights). */
  readonly southwest: SouthwestNamespace;

  constructor(options: ClientOptions = {}) {
    super();
    const apiKey = options.apiKey ?? process.env.SCRAPEUNBLOCKER_KEY;
    if (!apiKey) {
      throw new Error(
        "No API key provided. Pass { apiKey } or set the SCRAPEUNBLOCKER_KEY " +
          "environment variable. Get your key at https://app.scrapeunblocker.com",
      );
    }
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.userAgent = userAgentFor(options.userAgent);
    this.skyscanner = new SkyscannerNamespace(this);
    this.southwest = new SouthwestNamespace(this);
  }

  /**
   * POST `path` with `params` as the query string, retrying transient
   * failures. A non-2xx answer throws its typed error, except, with
   * `acceptOriginImage`, the target's own 404/410 delivered as an image.
   */
  private async request(
    path: string,
    params: Params,
    options: { acceptOriginImage?: boolean } = {},
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}?${buildQuery(params)}`;
    let attempt = 0;
    for (;;) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeout);
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            [API_KEY_HEADER]: this.apiKey,
            "User-Agent": this.userAgent,
            Accept: "*/*",
          },
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Error && err.name === "AbortError") {
          throw new ScrapeTimeoutError(`Request to ${path} timed out after ${this.timeout}ms`);
        }
        if (attempt < this.maxRetries) {
          await sleep(Math.min(500 * 2 ** attempt, 8000));
          attempt += 1;
          continue;
        }
        throw new ConnectionError(err instanceof Error ? err.message : String(err));
      }
      clearTimeout(timer);

      if (RETRYABLE.has(response.status) && attempt < this.maxRetries) {
        await sleep(Math.min(500 * 2 ** attempt, 8000));
        attempt += 1;
        continue;
      }

      if (!response.ok && !(options.acceptOriginImage && isOriginImage(response))) {
        const body = await response.text().catch(() => undefined);
        throw errorForStatus(response.status, body, response.headers);
      }
      return response;
    }
  }

  /** @internal */
  async postJson(path: string, params: Params): Promise<unknown> {
    const response = await this.request(path, params);
    return response.json();
  }

  /** Fetch a URL and return the fully rendered HTML. */
  async getPageSource(
    url: string,
    options?: PageOptions & { listElements?: false },
  ): Promise<string>;
  /**
   * Fetch a URL with `listElements: true` and return the matched elements as
   * JSON (`{ url, count, elements }`) instead of HTML.
   */
  async getPageSource(
    url: string,
    options: PageOptions & { listElements: true },
  ): Promise<ListElementsResult>;
  /**
   * Fetch a URL and return the fully rendered HTML.
   *
   * Pass `steps` to drive the page in a real browser after it loads (click,
   * type, scroll, wait for a selector); such a request runs once and is
   * non-idempotent, and a failed step surfaces as a {@link ValidationError}
   * (HTTP 422) whose `body` holds the `step_failed` JSON. Pass
   * `listElements: true` to get `{ url, count, elements }` JSON instead of HTML.
   * Pass `session` to send calls with the same id through the same proxy IP
   * (see {@link PageOptions.session}); the returned page does not say whether
   * the IP changed.
   *
   * Throws {@link TargetNotFoundError} when the target page itself answers
   * 404 or 410 (billed; the not-found page is on `.html`).
   */
  async getPageSource(
    url: string,
    options: PageOptions = {},
  ): Promise<string | ListElementsResult> {
    const response = await this.request("/getPageSource", {
      url,
      proxy_country: options.proxyCountry,
      time_sleep: options.timeSleep,
      method: options.method,
      value: options.value,
      method_timeout: options.methodTimeout,
      steps: options.steps ? JSON.stringify(options.steps) : undefined,
      list_elements: options.listElements ? true : undefined,
      session: options.session,
    });
    if (options.listElements) {
      return (await response.json()) as ListElementsResult;
    }
    return response.text();
  }

  /**
   * Fetch a URL and return the rendered page as clean Markdown.
   *
   * Built for LLMs, agents and RAG pipelines. The page is rendered in a real
   * browser behind the same anti-bot bypass chain as `getPageSource()`, then
   * converted to Markdown: headings, lists, tables, absolute links, images with
   * their alt text and code blocks, without scripts, styles, navigation,
   * footers, forms or hidden elements. Billed like an HTML call.
   *
   * `mainContentOnly` (default `true`) keeps only the page's main content,
   * without navigation, the site header, footer and sidebars; pass `false` to
   * convert the whole page. Takes the same `proxyCountry`, `timeSleep`,
   * `method` / `value` / `methodTimeout`, `steps` and `session` options as
   * `getPageSource()`.
   *
   * Throws {@link TargetNotFoundError} when the target page itself answers
   * 404 or 410 (billed; the not-found page, as Markdown, is on `.html`).
   */
  async getMarkdown(url: string, options: MarkdownOptions = {}): Promise<string> {
    const response = await this.request("/getPageSource", {
      url,
      markdown: true,
      main_content_only: options.mainContentOnly === false ? false : undefined,
      proxy_country: options.proxyCountry,
      time_sleep: options.timeSleep,
      method: options.method,
      value: options.value,
      method_timeout: options.methodTimeout,
      steps: options.steps ? JSON.stringify(options.steps) : undefined,
      session: options.session,
    });
    return response.text();
  }

  /**
   * Fetch a URL and return structured JSON instead of HTML.
   *
   * When the page rendered but held no structured data, the result has
   * `dataExtracted: false`, empty `data` and the rendered page on `html`
   * (billed like `getPageSource()`). Throws {@link TargetNotFoundError}
   * (billed, `html` undefined) when the target page itself answered 404 or 410.
   */
  async getParsed(url: string, options: ParsedOptions = {}): Promise<ParsedPage> {
    const response = await this.request("/getPageSource", {
      url,
      parsed_data: true,
      proxy_country: options.proxyCountry,
      time_sleep: options.timeSleep,
      refresh_rules: options.refreshRules ? true : undefined,
      rules_hint: options.rulesHint,
      session: options.session,
    });
    const payload = (await response.json()) as Record<string, unknown>;
    const inner = (payload.data ?? payload) as Record<string, unknown>;
    return {
      pageType: inner.page_type as string | undefined,
      source: inner.source as string | undefined,
      data: inner.data,
      dataExtracted: payload.data_extracted !== false,
      html: typeof payload.html === "string" ? payload.html : undefined,
      detail: typeof payload.detail === "string" ? payload.detail : undefined,
      raw: payload,
      sessionChanged: isSessionChanged(response),
    };
  }

  /** Fetch a URL and also return the cookies and proxy that served it. */
  async getPageWithCookies(url: string, options: PageOptions = {}): Promise<PageResult> {
    const response = await this.request("/getPageSource", {
      url,
      get_cookies: true,
      proxy_country: options.proxyCountry,
      time_sleep: options.timeSleep,
      session: options.session,
    });
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      html: (payload.html ?? payload.page_source ?? payload.content) as string | undefined,
      cookies: payload.cookies,
      proxy: (payload.proxy ?? payload.proxy_address) as string | undefined,
      raw: payload,
      sessionChanged: isSessionChanged(response),
    };
  }

  /**
   * Fetch a URL and also return the target's status, final URL and headers.
   *
   * The page is rendered as usual and comes back with the status the target
   * answered with (`statusCode`), the URL after redirects (`finalUrl`), the
   * target's response headers (`headers`, lowercase names; `set-cookie` is
   * always a list) and the headers that were sent to it (`requestHeaders`).
   * Each of these, and `proxy`, is null when it could not be observed. A
   * target's own 401, 451 or 5xx page is returned like any other page, with
   * that status in `statusCode`. Pass `getCookies: true` to get `cookies` too.
   *
   * Throws {@link TargetNotFoundError} when the target page itself answers
   * 404 or 410 (billed; the not-found page is on `.html` and the full JSON,
   * headers included, on `.body`).
   */
  async getPageWithHeaders(url: string, options: PageHeadersOptions = {}): Promise<PageHeaders> {
    const response = await this.request("/getPageSource", {
      url,
      get_headers: true,
      get_cookies: options.getCookies ? true : undefined,
      proxy_country: options.proxyCountry,
      time_sleep: options.timeSleep,
      session: options.session,
    });
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      html: typeof payload.html === "string" ? payload.html : undefined,
      statusCode: typeof payload.status_code === "number" ? payload.status_code : null,
      finalUrl: typeof payload.final_url === "string" ? payload.final_url : null,
      headers: isRecord(payload.headers)
        ? (payload.headers as Record<string, string | string[]>)
        : null,
      requestHeaders: isRecord(payload.request_headers)
        ? (payload.request_headers as Record<string, string>)
        : null,
      proxy: typeof payload.proxy === "string" ? payload.proxy : null,
      cookies: payload.cookies,
      raw: payload,
      sessionChanged: isSessionChanged(response),
    };
  }

  /**
   * Fetch a URL and return the page's own XHR/fetch responses with it.
   *
   * Many sites render from a JSON API the page calls itself, and that API
   * often refuses direct requests (the page signs each call). The page is
   * rendered in a real browser and every XHR/fetch response whose URL
   * contains `captureXhr` comes back in the order the page received it: up to
   * 20 responses and 10 MB of bodies. Pass `steps` to make the page fire the
   * call. A failed step surfaces as a {@link ValidationError} (HTTP 422) whose
   * `body` holds the `step_failed` JSON, including `xhr`.
   */
  async getPageWithXhr(
    url: string,
    captureXhr: string,
    options: XhrCaptureOptions = {},
  ): Promise<CapturedPage> {
    const response = await this.request("/getPageSource", {
      url,
      capture_xhr: captureXhr,
      proxy_country: options.proxyCountry,
      steps: options.steps ? JSON.stringify(options.steps) : undefined,
      session: options.session,
    });
    const payload = (await response.json()) as Record<string, unknown>;
    const calls = Array.isArray(payload.xhr) ? (payload.xhr as Record<string, unknown>[]) : [];
    return {
      html: typeof payload.html === "string" ? payload.html : undefined,
      xhr: calls.map((c) => ({
        url: String(c.url ?? ""),
        method: String(c.method ?? "GET"),
        status: Number(c.status ?? 0),
        contentType: typeof c.content_type === "string" ? c.content_type : undefined,
        body: typeof c.body === "string" ? c.body : undefined,
        bodyOmitted: typeof c.body_omitted === "string" ? c.body_omitted : undefined,
      })),
      xhrTruncated: payload.xhr_truncated === true,
      proxy: typeof payload.proxy === "string" ? payload.proxy : undefined,
      raw: payload,
      sessionChanged: isSessionChanged(response),
    };
  }

  /**
   * Take a screenshot of the rendered page and return the image.
   *
   * The page is rendered in a real browser (desktop window) and photographed
   * after it loads and after your `steps`, so steps can close a cookie banner
   * or open a tab first. `fullPage: true` captures the whole scrollable page
   * instead of the visible window (cut at 16,000 px, see `clipped`); `format`
   * is "png" (default) or "jpeg", and a PNG over 10 MB comes back as a JPEG
   * (the result's `format` says which). Billed like an HTML call. A blocked
   * page throws {@link BlockedError} and a page whose screenshot could not be
   * taken throws {@link ServerError} (HTTP 502); neither is billed. A failed
   * step throws {@link ValidationError} (HTTP 422) whose `body` holds the
   * `step_failed` JSON. The API gives a screenshot call up to 90 seconds, so
   * keep the client's `timeout` above 120 s (the default is 180 s).
   *
   * When the target page itself answers 404 or 410, the image of its
   * not-found page is returned with `originStatus` set (billed) instead of
   * throwing {@link TargetNotFoundError}.
   *
   * @example
   * ```ts
   * const shot = await su.screenshot("https://example.com", { fullPage: true, format: "jpeg" });
   * await shot.save("example.jpg");
   * ```
   */
  async screenshot(url: string, options: ScreenshotOptions = {}): Promise<Screenshot> {
    const format = screenshotFormat(options.format);
    const response = await this.request(
      "/getPageSource",
      {
        url,
        screenshot: true,
        screenshot_full_page: options.fullPage ? true : undefined,
        screenshot_format: options.format === undefined ? undefined : format,
        proxy_country: options.proxyCountry,
        steps: options.steps ? JSON.stringify(options.steps) : undefined,
        session: options.session,
      },
      { acceptOriginImage: true },
    );
    const contentType = response.headers.get("content-type") ?? "";
    const got = imageFormat(contentType);
    if (!got) {
      throw new ScrapeUnblockerError(
        `Expected a PNG or JPEG screenshot, but the API answered with ${contentType || "no Content-Type"}.`,
      );
    }
    const data = new Uint8Array(await response.arrayBuffer());
    return {
      data,
      contentType,
      format: got,
      width: headerInt(response, "x-screenshot-width"),
      height: headerInt(response, "x-screenshot-height"),
      clipped: (response.headers.get("x-screenshot-clipped") ?? "").trim().toLowerCase() === "true",
      originStatus: headerInt(response, "x-origin-status"),
      sessionChanged: isSessionChanged(response),
      async save(path: string): Promise<void> {
        // Loaded on use, so the client still runs where there is no file system.
        const { writeFile } = await import("node:fs/promises");
        await writeFile(path, data);
      },
    };
  }

  /**
   * Run a Google search and return the parsed SERP as JSON: `organic` results
   * and `topAds` / `bottomAds` (title, real url, description, position,
   * displayedUrl, domain, favicon, sitelinks; organic adds source, date,
   * rating, richSnippet and thumbnail, ads advertiser), `aiOverview`,
   * `totalResults`, the `proxyCountry` and `language` actually used, and the
   * first page's other blocks: peopleAlsoAsk, relatedSearches,
   * relatedSearchLinks, knowledgeGraph, topStories, videos (title, url,
   * platform, channel, date, duration, views), shortVideos (title, url,
   * platform, channel, duration), images (title, url of the page, source,
   * imageUrl), discussions (social posts and forum threads: title, url,
   * platform, author, date, publishedAt, engagement, duration), localResults,
   * relatedWebsites (title, url, domain, source, ...), hotels (name, price,
   * priceRaw, currency, rating, ratingMax, reviews, stars, source, url, ...),
   * shoppingResults, sponsoredProducts (shopping ads: the shoppingResults
   * fields plus domain; url is null because an ad links through Google's
   * click tracker) and spellingCorrection (each empty or null when Google
   * shows none). Every block is read the same way whatever `language` the
   * page is in.
   *
   * Set `fullUrls: true` to wait until Google gives out every result's real
   * URL (the call takes up to about 40 seconds longer, billed the same).
   * Set `language` ("de", "pt-BR", ...) for the language of the Google
   * interface; English when omitted.
   */
  async serp(keyword: string, options: SerpOptions = {}): Promise<unknown> {
    return this.postJson("/serpApi", {
      keyword,
      proxy_country: options.proxyCountry,
      pages_to_check: options.pagesToCheck ?? 1,
      wait_after_load: options.waitAfterLoad || undefined,
      captcha_pause: options.captchaPause || undefined,
      full_urls: options.fullUrls ? true : undefined,
      language: options.language,
    });
  }

  /**
   * Search Google Local (Maps) and return the businesses as JSON.
   *
   * Returns about 20 businesses per result page, each with name, rating,
   * reviews, price, category, address, hours and a top review snippet. Local
   * results are location-sensitive - set `proxyCountry` (and optionally `gl`)
   * to target a market. Set `pages` to fetch up to ten result pages, merged
   * into one `results` list without repeats (each page that returned new
   * businesses is billed as one request, see `pagesFetched`); a search can run
   * out of results before `pages`.
   */
  async googleLocal(keyword: string, options: GoogleLocalOptions = {}): Promise<unknown> {
    return this.postJson("/maps/google-local", {
      keyword,
      proxy_country: options.proxyCountry,
      pages: options.pages,
      hl: options.hl,
      gl: options.gl,
    });
  }

  /**
   * Search Google Images and return the image results as JSON.
   *
   * Returns image results, each with the full-size `imageUrl` and its
   * `sourceDomain`, plus the source page URL, title, source name, thumbnail
   * URL, pixel dimensions and file size. Set `proxyCountry` to target a market
   * (the Google market follows it; `gl` is an optional override), `pages` to
   * fetch up to five result pages (each billed as one request, see
   * `pagesFetched`), and `maxResults` to cap the count. `timeRange` ("hour",
   * "day", "week", "month", "year") or `dateFrom` / `dateTo` ("YYYY-MM-DD")
   * keep only the images Google found in that period, e.g. the new ones since
   * the last scheduled scan; the two forms cannot be combined.
   */
  async googleImages(keyword: string, options: GoogleImagesOptions = {}): Promise<unknown> {
    return this.postJson("/images/google-search", {
      q: keyword,
      proxy_country: options.proxyCountry,
      pages: options.pages,
      gl: options.gl,
      max_results: options.maxResults,
      time_range: options.timeRange,
      date_from: options.dateFrom,
      date_to: options.dateTo,
    });
  }

  /**
   * Look up an advertiser's ads in the Meta (Facebook) Ad Library and return
   * them as JSON.
   *
   * Pass the `advertiser` name; scope the search with `country`, `activeStatus`,
   * `mediaType` and cap the count with `maxAds`. Omitted options fall back to
   * the API's own defaults.
   */
  async metaAdLibrary(advertiser: string, options: MetaAdLibraryOptions = {}): Promise<unknown> {
    return this.postJson("/ads/meta-ad-library", {
      advertiser,
      country: options.country,
      active_status: options.activeStatus,
      media_type: options.mediaType,
      max_ads: options.maxAds,
    });
  }

  /**
   * Search Oopbuy (1688 / Taobao / official) and return the products as JSON.
   *
   * Returns product listings (spu, title, price, monthly sales, image, url)
   * for a generic keyword. A brand keyword returns 200 with
   * `keywordRejected: true` and no products.
   */
  async oopbuySearch(keyword: string, options: OopbuySearchOptions = {}): Promise<unknown> {
    return this.postJson("/goods/oopbuy-search", {
      keyword,
      channel: options.channel,
      page: options.page,
      page_size: options.pageSize,
      sort: options.sort,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Search eBay and return the listings as JSON.
   *
   * Each listing carries title, numeric price and currency, condition (with a
   * normalised `conditionCode`), seller username and feedback, shipping cost,
   * sold/watcher/bid counts, image and a clean item URL.
   *
   * When eBay finds no exact match it still serves a page of loosely related
   * suggestions; the response then sets `exactMatches` to `false`, so check
   * that field before using the listings.
   */
  async ebaySearch(keyword: string, options: EbaySearchOptions = {}): Promise<unknown> {
    return this.postJson("/marketplace/ebay-search", {
      keyword,
      marketplace: options.marketplace,
      page: options.page,
      page_size: options.pageSize,
      condition: options.condition,
      sort: options.sort,
      listing_type: options.listingType,
      min_price: options.minPrice,
      max_price: options.maxPrice,
      free_shipping: options.freeShipping || undefined,
      seller: options.seller,
      category: options.category,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Scrape one Amazon product by ASIN or URL and return it as JSON.
   *
   * Returns title, brand, numeric price and currency, list price and savings,
   * availability, rating, review count, seller, feature bullets, categories and
   * images. Prices come back in the marketplace's own currency: `proxyCountry`
   * defaults to the marketplace's home country (amazon.com -> US). Pass either
   * `asin` (with `marketplace`) or a `url`.
   */
  async amazonProduct(options: AmazonProductOptions = {}): Promise<unknown> {
    return this.postJson("/marketplace/amazon-product", {
      asin: options.asin,
      url: options.url,
      marketplace: options.marketplace,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Search Amazon and return the result cards as JSON.
   *
   * Each card carries asin, title, numeric price and currency, list price,
   * rating, review count, a clean product URL, image and the sponsored / prime
   * flags. Fetch a card's full detail with {@link amazonProduct}. Prices are in
   * the marketplace's own currency.
   */
  async amazonSearch(keyword: string, options: AmazonSearchOptions = {}): Promise<unknown> {
    return this.postJson("/marketplace/amazon-search", {
      keyword,
      marketplace: options.marketplace,
      page: options.page,
      sort: options.sort,
      min_price: options.minPrice,
      max_price: options.maxPrice,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Fetch an image and return its bytes exactly as the image host serves them -
   * the original format (JPEG, PNG, WebP, AVIF, GIF, SVG, ...), nothing
   * re-encoded. `url` must point at the image itself: a page URL throws
   * {@link UnsupportedContentError}, and an image the host answers 404 or 410
   * for throws {@link TargetNotFoundError}.
   */
  async getImage(url: string, options: { proxyCountry?: string } = {}): Promise<Uint8Array> {
    const response = await this.request("/getImage", {
      url,
      proxy_country: options.proxyCountry,
    });
    return new Uint8Array(await response.arrayBuffer());
  }
  /**
   * Scrape a public TikTok creator profile and its newest videos.
   *
   * Returns the exact follower, following, like and video counts (TikTok shows
   * rounded numbers and keeps exact ones underneath), bio, bio link, verified /
   * private / organization / seller flags, avatar, and a `videos` array of the
   * creator's newest posts - each in the full {@link tiktokVideo} shape. Up to
   * 10 videos come from TikTok's server-rendered widget in seconds; asking for
   * more (up to 200) scrolls the real grid in a browser session. No login.
   */
  async tiktokProfile(username: string, options: TikTokProfileOptions = {}): Promise<unknown> {
    return this.postJson("/social/tiktok-profile", {
      username,
      max_videos: options.maxVideos,
      video_details: options.videoDetails === false ? false : undefined,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Scrape one TikTok video or photo post.
   *
   * Returns description, hashtags, mentions, language, publish date, exact
   * `stats` (plays, likes, comments, shares, saves, reposts), the author with
   * their stats, `video` (duration, size, codec, cover, play / download URLs,
   * per-quality variants, subtitle tracks), `images` for photo posts, `music`,
   * `flags`, content `labels` and location. With `includeTranscript` the
   * subtitle track is downloaded and returned as text in `transcript`.
   */
  async tiktokVideo(url: string, options: TikTokVideoOptions = {}): Promise<unknown> {
    return this.postJson("/social/tiktok-video", {
      url,
      include_transcript: options.includeTranscript || undefined,
      transcript_language: options.transcriptLanguage,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Scrape a TikTok hashtag: total views and videos plus its videos (up to
   * 200), each in the full {@link tiktokVideo} shape.
   */
  async tiktokHashtag(hashtag: string, options: TikTokHashtagOptions = {}): Promise<unknown> {
    return this.postJson("/social/tiktok-hashtag", {
      hashtag,
      max_videos: options.maxVideos,
      video_details: options.videoDetails === false ? false : undefined,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Search TikTok videos by keyword. Runs in a browser session that clears
   * TikTok's captcha, so `results` carry TikTok's own ranking (region via
   * `proxyCountry`), each in the full {@link tiktokVideo} shape. 20-45 s.
   */
  async tiktokSearch(query: string, options: TikTokSearchOptions = {}): Promise<unknown> {
    return this.postJson("/social/tiktok-search", {
      query,
      max_results: options.maxResults,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Scrape the comments of a TikTok post (text, date, likes, reply count,
   * author, creator flags, preloaded replies) plus `totalComments` and
   * `hasMore`. Runs in a browser session that clears TikTok's captcha. 20-45 s.
   */
  async tiktokComments(url: string, options: TikTokCommentsOptions = {}): Promise<unknown> {
    return this.postJson("/social/tiktok-comments", {
      url,
      max_comments: options.maxComments,
      proxy_country: options.proxyCountry,
    });
  }

  /**
   * Search Temu by keyword. Returns the matching product urls (about 40 per
   * page); fetch each url's data with {@link temuProduct}.
   * @deprecated Temu's plugin is unlisted; kept for compatibility.
   * @param keyword Search phrase, e.g. 'kids toys' or 'phone case'.
   * Calls `POST /goods/temu-search`.
   */
  temuSearch(keyword: string, options: TemuSearchOptions = {}): Promise<unknown> {
    return this.postJson("/goods/temu-search", {
      keyword: keyword,
      limit: options.limit,
      sort: options.sort,
    });
  }

  /**
   * Scrape a Temu product page.
   * @deprecated Temu's plugin is unlisted; kept for compatibility.
   * @param url Full Temu product url, e.g. 'https://www.temu.com/xyz-g-601099512345678.html'. Must
   * be a product page (its path ends in `-g-<id>.html`).
   * Calls `POST /goods/temu-product`.
   */
  temuProduct(url: string): Promise<unknown> {
    return this.postJson("/goods/temu-product", {
      url: url,
    });
  }

}
