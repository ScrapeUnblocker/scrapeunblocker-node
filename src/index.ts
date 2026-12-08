/**
 * Official Node.js client for the ScrapeUnblocker web scraping API.
 *
 * @example
 * ```ts
 * import { ScrapeUnblockerClient } from "scrapeunblocker";
 *
 * const su = new ScrapeUnblockerClient(); // reads SCRAPEUNBLOCKER_KEY
 * const html = await su.getPageSource("https://example.com");
 * const product = await su.getParsed("https://www.amazon.com/dp/B08N5WRWNW");
 * ```
 */

export { ScrapeUnblockerClient } from "./client.js";
export { ScrapeUnblockerClient as Client } from "./client.js";
export * from "./errors.js";
export * from "./plugins.js";
export type {
  ClientOptions,
  PageOptions,
  MarkdownOptions,
  ParsedOptions,
  ParsedPage,
  PageResult,
  PageHeaders,
  PageHeadersOptions,
  CapturedPage,
  XhrCall,
  XhrCaptureOptions,
  Screenshot,
  ScreenshotFormat,
  ScreenshotOptions,
  SerpOptions,
  GoogleLocalOptions,
  MetaAdLibraryOptions,
  OopbuySearchOptions,
  EbaySearchOptions,
  AmazonProductOptions,
  AmazonSearchOptions,
  TikTokProfileOptions,
  TikTokVideoOptions,
  TikTokHashtagOptions,
  TikTokSearchOptions,
  TikTokCommentsOptions,
  TemuSearchOptions,
  SelectorType,
  PressKey,
  BrowserStep,
  WaitForStep,
  WaitForTextStep,
  WaitStep,
  ClickStep,
  TypeStep,
  SelectStep,
  PressKeyStep,
  ScrollStep,
  ListElementsResult,
} from "./types.js";
