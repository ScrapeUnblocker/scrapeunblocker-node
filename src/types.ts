/** Options accepted by {@link ScrapeUnblockerClient}. */
export interface ClientOptions {
  /** Your API key. Falls back to the `SCRAPEUNBLOCKER_KEY` env var. */
  apiKey?: string;
  /** Override the API host (rarely needed). */
  baseUrl?: string;
  /** Per-request timeout in milliseconds. Default 180000. */
  timeout?: number;
  /** Retries for transient failures (429/5xx and network errors). Default 2. */
  maxRetries?: number;
  /**
   * Product token of the app built on this client, e.g. `"my-app/1.2.0"`. Sent after the SDK's
   * own token in the User-Agent (`scrapeunblocker-node/<version> my-app/1.2.0`).
   */
  userAgent?: string;
}

/** How a step's `selector` is interpreted. Defaults to "css". */
export type SelectorType = "css" | "xPath" | "className" | "tagName";

/** A key name accepted by the `press_key` browser step. */
export type PressKey =
  | "Enter"
  | "Tab"
  | "Escape"
  | "Backspace"
  | "Delete"
  | "Space"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown";

/** Wait until an element matching `selector` is present. */
export interface WaitForStep {
  action: "wait_for";
  selector: string;
  selector_type?: SelectorType;
  timeout_ms?: number;
}

/** Wait until the given text appears anywhere on the page. */
export interface WaitForTextStep {
  action: "wait_for_text";
  /** The text to wait for. */
  value: string;
  timeout_ms?: number;
}

/** Wait a fixed number of milliseconds. */
export interface WaitStep {
  action: "wait";
  /** Milliseconds to wait. */
  value: number;
}

/** Click the first element matching `selector`. */
export interface ClickStep {
  action: "click";
  selector: string;
  selector_type?: SelectorType;
  timeout_ms?: number;
}

/** Type text into an input, with human-like keystrokes. */
export interface TypeStep {
  action: "type";
  selector: string;
  selector_type?: SelectorType;
  /** The text to type. */
  value: string;
  /** Clear the field before typing. */
  clear?: boolean;
  timeout_ms?: number;
}

/** Select an option in a `<select>` by value. */
export interface SelectStep {
  action: "select";
  selector: string;
  selector_type?: SelectorType;
  /** The option value to select. */
  value: string;
  timeout_ms?: number;
}

/** Press a keyboard key. */
export interface PressKeyStep {
  action: "press_key";
  value: PressKey;
}

/** Scroll to the bottom, or by a pixel amount. */
export interface ScrollStep {
  action: "scroll";
  /** "bottom" or an integer pixel amount. */
  value: "bottom" | number;
}

/**
 * One ordered browser action, run in a real browser after the page loads.
 *
 * A request carrying `steps` runs once and is non-idempotent. If a step fails,
 * the API answers HTTP 422 (surfaced as {@link ValidationError}) with a JSON
 * body: `{ error: "step_failed", step_index, action, reason, selector, html }`.
 */
export type BrowserStep =
  | WaitForStep
  | WaitForTextStep
  | WaitStep
  | ClickStep
  | TypeStep
  | SelectStep
  | PressKeyStep
  | ScrollStep;

/** The JSON returned by `getPageSource` when `listElements` is set. */
export interface ListElementsResult {
  /** The final page URL. */
  url: string;
  /** How many elements were returned. */
  count: number;
  /** The matched elements. */
  elements: unknown[];
}

/** Common options for a page fetch. */
export interface PageOptions {
  /** ISO country code to route through (e.g. "US"). */
  proxyCountry?: string;
  /** Extra seconds to wait after load before capture. */
  timeSleep?: number;
  /** Advanced render-wait method ("css", "js", ...). */
  method?: string;
  /** The selector/expression paired with `method`. */
  value?: string;
  /** Cap in seconds for the render-wait method. */
  methodTimeout?: number;
  /**
   * Ordered browser actions to run after the page loads (click, type, scroll,
   * wait for a selector, ...). JSON-encoded into the `steps` query param.
   * A request with steps runs once and is non-idempotent.
   */
  steps?: BrowserStep[];
  /**
   * Return JSON (`{ url, count, elements }`) instead of HTML. When true,
   * `getPageSource` resolves to a {@link ListElementsResult}.
   */
  listElements?: boolean;
  /**
   * Send calls that pass the same id through the same proxy IP (maps to
   * `session`): 1-64 letters, digits, `_`, `.` or `-`; anything else is a 422
   * {@link ValidationError}. The session is private to your API key and
   * expires after 10 minutes without calls. When its IP cannot get the page,
   * the call is answered through another IP and the session moves to it. Up
   * to 4 calls of a session run on its IP at once; more parallel calls are
   * answered through other IPs. A different `proxyCountry` gets a new IP in
   * that country. The results of `getParsed`, `getPageWithCookies`,
   * `getPageWithHeaders`, `getPageWithXhr` and `screenshot` report this in
   * `sessionChanged`; `getPageSource` and `getMarkdown` return a plain string
   * and do not.
   */
  session?: string;
}

/**
 * Options for {@link ScrapeUnblockerClient.getMarkdown}: the page-fetch options
 * of `getPageSource` (without `listElements`) plus `mainContentOnly`.
 */
export interface MarkdownOptions extends Omit<PageOptions, "listElements"> {
  /**
   * Keep only the page's main content, without navigation, the site header,
   * footer and sidebars. Default `true`; pass `false` to convert the whole page.
   */
  mainContentOnly?: boolean;
}

/** Options for {@link ScrapeUnblockerClient.getParsed}. */
export interface ParsedOptions {
  proxyCountry?: string;
  timeSleep?: number;
  /** Force-regenerate the cached extraction rules for this domain. */
  refreshRules?: boolean;
  /** Free-text steer for regeneration, e.g. "price is missing". */
  rulesHint?: string;
  /** Send calls that pass the same id through the same proxy IP; see {@link PageOptions.session}. */
  session?: string;
}

/** Structured data extracted from a page (`getParsed`). */
export interface ParsedPage {
  /** What the API classified the page as, e.g. "product". */
  pageType?: string;
  /** How the data was extracted (Schema.org, __NEXT_DATA__, AI rules). */
  source?: string;
  /** The extracted fields. */
  data: unknown;
  /**
   * `false` when the page rendered but no structured data could be extracted
   * from it: `data` is empty and `html` holds the rendered page. The call is
   * billed like `getPageSource()`.
   */
  dataExtracted: boolean;
  /** The rendered page, sent only when `dataExtracted` is `false`. */
  html?: string;
  /** The API's explanation, sent only when `dataExtracted` is `false`. */
  detail?: string;
  /** The full JSON payload as returned by the API. */
  raw: Record<string, unknown>;
  /**
   * True when the call named a `session` and was answered through a different
   * IP than the session's (the `X-Session-Changed: true` response header).
   * Always false without a session.
   */
  sessionChanged: boolean;
}

/** Options for {@link ScrapeUnblockerClient.getPageWithXhr}. */
export interface XhrCaptureOptions {
  /** ISO country code to route through (e.g. "US"). */
  proxyCountry?: string;
  /**
   * Browser actions that make the page fire the call (a search, "load more");
   * same format as {@link PageOptions.steps}.
   */
  steps?: BrowserStep[];
  /** Send calls that pass the same id through the same proxy IP; see {@link PageOptions.session}. */
  session?: string;
}

/** One XHR/fetch response the page received (`getPageWithXhr`). */
export interface XhrCall {
  /** The URL the page requested. */
  url: string;
  /** The HTTP method, e.g. "GET". */
  method: string;
  /** The status the site answered; 0 when the request failed without a response. */
  status: number;
  /** The response's Content-Type. */
  contentType?: string;
  /** The response body as text; undefined when not returned (see `bodyOmitted`). */
  body?: string;
  /** Why `body` is missing: "binary", "size_limit", "in_flight", "redirect", "unavailable" or "request_failed". */
  bodyOmitted?: string;
}

/** A page plus the XHR/fetch responses it received (`getPageWithXhr`). */
export interface CapturedPage {
  /** The rendered page. */
  html?: string;
  /** The matching responses in the order the page received them. */
  xhr: XhrCall[];
  /** True when more responses matched than were returned. */
  xhrTruncated: boolean;
  /** Country of the exit that served the request. */
  proxy?: string;
  /** The full JSON payload as returned by the API. */
  raw: Record<string, unknown>;
  /**
   * True when the call named a `session` and was answered through a different
   * IP than the session's (the `X-Session-Changed: true` response header).
   * Always false without a session.
   */
  sessionChanged: boolean;
}

/** An image format a screenshot can be taken in. */
export type ScreenshotFormat = "png" | "jpeg";

/** Options for {@link ScrapeUnblockerClient.screenshot}. */
export interface ScreenshotOptions {
  /**
   * Capture the whole scrollable page instead of the visible window (maps to
   * `screenshot_full_page`). Default `false`. The page is scrolled once first,
   * so images that load on scroll are on it; a page taller than 16,000 px is
   * cut there and the result has `clipped: true`.
   */
  fullPage?: boolean;
  /**
   * "png" (default, lossless) or "jpeg" (smaller); "jpg" is read as "jpeg"
   * (maps to `screenshot_format`). A PNG over 10 MB comes back as a JPEG: the
   * result's `format` says which one you got.
   */
  format?: ScreenshotFormat | "jpg";
  /** ISO country code to route through (e.g. "US"). */
  proxyCountry?: string;
  /**
   * Browser actions run before the screenshot is taken (close a cookie
   * banner, open a tab); same format as {@link PageOptions.steps}.
   */
  steps?: BrowserStep[];
  /** Send calls that pass the same id through the same proxy IP; see {@link PageOptions.session}. */
  session?: string;
}

/** An image of the rendered page (`screenshot`). */
export interface Screenshot {
  /** The image bytes, as the API sent them. */
  data: Uint8Array;
  /** The response's Content-Type, e.g. "image/png". */
  contentType: string;
  /** The image's format, read from `contentType`. */
  format: ScreenshotFormat;
  /** Width in pixels (`X-Screenshot-Width`); null when the API did not send it. */
  width: number | null;
  /** Height in pixels (`X-Screenshot-Height`); null when the API did not send it. */
  height: number | null;
  /** True when a full page was taller than 16,000 px and was cut there (`X-Screenshot-Clipped`). */
  clipped: boolean;
  /**
   * The target's own status when it answered 404 or 410 (`X-Origin-Status`):
   * the image then shows its not-found page, and the call is billed. Null for
   * a page the target served normally.
   */
  originStatus: number | null;
  /**
   * True when the call named a `session` and was answered through a different
   * IP than the session's (the `X-Session-Changed: true` response header).
   * Always false without a session.
   */
  sessionChanged: boolean;
  /** Write the image to a file (e.g. "page.png"), replacing it if it exists. */
  save(path: string): Promise<void>;
}

/** HTML plus the cookies and proxy that served it (`getPageWithCookies`). */
export interface PageResult {
  html?: string;
  cookies?: unknown;
  proxy?: string;
  raw: Record<string, unknown>;
  /**
   * True when the call named a `session` and was answered through a different
   * IP than the session's (the `X-Session-Changed: true` response header).
   * Always false without a session.
   */
  sessionChanged: boolean;
}

/** Options for {@link ScrapeUnblockerClient.getPageWithHeaders}. */
export interface PageHeadersOptions {
  /** Also return the cookies set during the visit (maps to `get_cookies`). */
  getCookies?: boolean;
  /** ISO country code to route through (e.g. "US"). */
  proxyCountry?: string;
  /** Extra seconds to wait after load before capture. */
  timeSleep?: number;
  /** Send calls that pass the same id through the same proxy IP; see {@link PageOptions.session}. */
  session?: string;
}

/** A page plus the target's status, final URL and headers (`getPageWithHeaders`). */
export interface PageHeaders {
  /** The rendered page. */
  html?: string;
  /** The status the target answered with; null when it could not be observed. */
  statusCode: number | null;
  /** The URL after redirects; null when it could not be observed. */
  finalUrl: string | null;
  /**
   * The target's response headers with lowercase names. A repeated header is
   * joined with ", ", except `set-cookie`, which is always a list of strings.
   * Null when the render path could not observe the headers.
   */
  headers: Record<string, string | string[]> | null;
  /** The headers actually sent to the target (lowercase name -> value); null when not observed. */
  requestHeaders: Record<string, string> | null;
  /** Country of the exit that served the request (lowercase ISO-2); null when not known. */
  proxy: string | null;
  /** The cookies set during the visit, sent only with `getCookies: true`. */
  cookies?: unknown;
  /** The full JSON payload as returned by the API. */
  raw: Record<string, unknown>;
  /**
   * True when the call named a `session` and was answered through a different
   * IP than the session's (the `X-Session-Changed: true` response header).
   * Always false without a session.
   */
  sessionChanged: boolean;
}

/** Options for {@link ScrapeUnblockerClient.serp}. */
export interface SerpOptions {
  proxyCountry?: string;
  pagesToCheck?: number;
  waitAfterLoad?: number;
  /** @deprecated Kept for compatibility; the API ignores it. */
  captchaPause?: number;
  /**
   * Wait until Google gives out every result's real URL (maps to `full_urls`).
   * Google releases a results page's links a few at a time, the last ones up
   * to about 40 seconds after the search. Without this flag the call returns
   * sooner, and a result whose link has not come yet has the site's home page
   * as its `url` (or a Google redirect link when Google shows no site). With
   * it, the call takes up to about 40 seconds longer, and the links of the
   * page's video, short video, discussion and related-website cards are
   * followed to the real page as well. Billed the same.
   */
  fullUrls?: boolean;
  /**
   * Language of the Google interface, as a language code: "de", "fr",
   * "pt-BR", "zh-TW" (Google's `hl`). English when omitted. It is more than
   * the labels: Google ranks by it too, so `language: "de"` with
   * `proxyCountry: "DE"` returns what a German user sees (German Wikipedia,
   * the brand's German accounts). The response's `language` says which
   * language was used. A value that is not a language code makes the call
   * throw `ValidationError` (422).
   */
  language?: string;
}

/** Options for {@link ScrapeUnblockerClient.googleLocal}. */
export interface GoogleLocalOptions {
  /** Proxy country (ISO-2, e.g. "US"). Local results are location-sensitive. */
  proxyCountry?: string;
  /**
   * Result pages to fetch (1-10, ~20 businesses each), merged into one `results`
   * list without repeats. Each page that returned new businesses is billed as one
   * request (see `pagesFetched`); a search can run out of results sooner.
   */
  pages?: number;
  /** Google UI language (e.g. "en", "de"). */
  hl?: string;
  /** Google country of search (ISO-2 lowercase, e.g. "us"). */
  gl?: string;
}

/** Options for {@link ScrapeUnblockerClient.googleImages}. */
export interface GoogleImagesOptions {
  /** Country to search from (ISO-2, e.g. "US"). The Google market follows it. */
  proxyCountry?: string;
  /** Result pages to fetch (1-5, ~100 results each). Each page fetched is billed as one request. */
  pages?: number;
  /** Optional Google market override (ISO-2 lowercase, e.g. "de"); unset = follows `proxyCountry`. */
  gl?: string;
  /** Optional cap on the number of results (1-500, maps to `max_results`). */
  maxResults?: number;
  /**
   * Only images Google found within this recent period: "hour", "day", "week",
   * "month" or "year" (maps to `time_range`). On a scheduled scan, set it to the
   * interval between scans to get only the new images. Cannot be combined with
   * `dateFrom` / `dateTo`.
   */
  timeRange?: string;
  /** Only images Google found on or after this date, "YYYY-MM-DD" (maps to `date_from`). Works alone or with `dateTo`. */
  dateFrom?: string;
  /** Only images Google found on or before this date, "YYYY-MM-DD" (maps to `date_to`). Works alone or with `dateFrom`. */
  dateTo?: string;
}

/** Options for {@link ScrapeUnblockerClient.metaAdLibrary}. */
export interface MetaAdLibraryOptions {
  /** ISO-2 country to scope the ad search to (e.g. "US"). */
  country?: string;
  /** Ad activity filter, e.g. "active" or "inactive" (maps to `active_status`). */
  activeStatus?: string;
  /** Media type filter, e.g. "image", "video" (maps to `media_type`). */
  mediaType?: string;
  /** Cap on how many ads to return (maps to `max_ads`). */
  maxAds?: number;
}

/** Options for {@link ScrapeUnblockerClient.oopbuySearch}. */
export interface EbaySearchOptions {
  /** Regional eBay site, e.g. "ebay.com" (default), "ebay.de", "ebay.co.uk". */
  marketplace?: string;
  /** Result page number. Default 1. */
  page?: number;
  /** Listings per page: 60 (default), 120 or 240. */
  pageSize?: number;
  /** "new", "open_box", "refurbished", "used" or "for_parts". */
  condition?: string;
  /** "best_match" (default), "newly_listed", "ending_soon", "price_asc" or "price_desc". */
  sort?: string;
  /** "all" (default), "buy_it_now" or "auction". */
  listingType?: string;
  /** Lowest price to include, in the marketplace's currency. */
  minPrice?: number;
  /** Highest price to include, in the marketplace's currency. */
  maxPrice?: number;
  /** Keep only listings eBay marks as free delivery. */
  freeShipping?: boolean;
  /** Restrict the search to one seller's username. */
  seller?: string;
  /** eBay category id to search inside, e.g. "131090" for vehicle parts. */
  category?: string;
  /** Proxy country (ISO-2, e.g. "US"). */
  proxyCountry?: string;
}

export interface AmazonProductOptions {
  /** 10-char ASIN, e.g. "B0BSHF7WHW" (books use their ISBN-10). */
  asin?: string;
  /** Full product URL instead of `asin`; the ASIN and marketplace are read from it. */
  url?: string;
  /** Regional Amazon site the ASIN belongs to. Default "amazon.com". */
  marketplace?: string;
  /** Proxy country (ISO-2). Defaults to the marketplace's home country. */
  proxyCountry?: string;
}

export interface AmazonSearchOptions {
  /** Regional Amazon site, e.g. "amazon.com" (default), "amazon.de". */
  marketplace?: string;
  /** Result page number. Default 1. */
  page?: number;
  /** "featured" (default), "price_asc", "price_desc", "avg_review" or "newest". */
  sort?: string;
  /** Lowest price to include, in the marketplace's currency. */
  minPrice?: number;
  /** Highest price to include, in the marketplace's currency. */
  maxPrice?: number;
  /** Proxy country (ISO-2). Defaults to the marketplace's home country. */
  proxyCountry?: string;
}

export interface OopbuySearchOptions {
  /** Marketplace channel: "1688" (default), "taobao" or "official". */
  channel?: string;
  /** Result page number. Default 1. */
  page?: number;
  /** Results per page. Default 20, max 60. */
  pageSize?: number;
  /** Sort order: "default", "price_asc", "price_desc" or "best_selling". */
  sort?: string;
  /** Proxy country (ISO-2, e.g. "US"). */
  proxyCountry?: string;
}

export interface TikTokProfileOptions {
  /** Newest videos to include, 0-200. Default 10. 0 = profile only. */
  maxVideos?: number;
  /** Read each widget-listed video's own page for exact engagement, music and media URLs. Default true. */
  videoDetails?: boolean;
  /** Proxy country (ISO-2); only for region-locked items. */
  proxyCountry?: string;
}

export interface TikTokVideoOptions {
  /** Also download the subtitle track and return it as plain text in `transcript`. */
  includeTranscript?: boolean;
  /** Preferred subtitle language when several exist, e.g. "eng-US" or "eng". */
  transcriptLanguage?: string;
  /** Proxy country (ISO-2). */
  proxyCountry?: string;
}

export interface TikTokHashtagOptions {
  /** Videos to include, 0-200. Default 10. 0 = totals only. */
  maxVideos?: number;
  /** Read each widget-listed video's own page for the full video shape. Default true. */
  videoDetails?: boolean;
  /** Proxy country (ISO-2). */
  proxyCountry?: string;
}

export interface TikTokSearchOptions {
  /** Videos to return, 1-200. Default 20. */
  maxResults?: number;
  /** Proxy country (ISO-2) - the region TikTok ranks for. */
  proxyCountry?: string;
}

export interface TikTokCommentsOptions {
  /** Top-level comments to return, 1-500. Default 50. */
  maxComments?: number;
  /** Proxy country (ISO-2). */
  proxyCountry?: string;
}

/**
 * Options for `temuSearch`.
 * @deprecated Temu's plugin is unlisted; kept for compatibility.
 */
export interface TemuSearchOptions {
  /**
   * Max product urls to return (one search page carries ~40). API default: 40.
   */
  limit?: number;
  /**
   * Result order, using Temu's own sort: `relevance` (default), `best_selling` (top sales), `recent`
   * (most recent), `price_asc` (price low to high) or `price_desc` (price high to low). API default:
   * relevance.
   */
  sort?: string;
}
