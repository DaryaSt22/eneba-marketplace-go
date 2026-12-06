import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test as base, type Page, type Request } from "@playwright/test";
import { collectBrowserCoverage, savePageCoverage } from "./coverage";

const resultsDir = process.env.MARKETPLACE_ALLURE_RESULTS;
const diagnosticsDir = process.env.MARKETPLACE_TEST_DIAGNOSTICS;

/** Safe request and response facts for a storefront API exchange. */
interface ApiExchange {
  method: "GET" | "POST";
  url: string;
  startedAt: number;
  durationMs?: number;
  status?: number;
  failed?: boolean;
  contentType?: "application/json";
  summary?: {
    itemCount?: number;
    offerCount?: number;
    authenticated?: boolean;
    orderCreated?: boolean;
    errorCode?: string;
  };
}

/** Declares a storefront behavior and its primary test level before fixtures run. */
export function storefrontBehavior(
  feature: string,
  story: string,
  annotations: { type: string; description?: string }[] = [],
) {
  return {
    tag: "@end-to-end",
    annotation: [
      { type: "allure.label.epic", description: "Marketplace" },
      { type: "allure.label.feature", description: feature },
      { type: "allure.label.story", description: story },
      ...annotations,
    ],
  };
}

/** Records a browser action and, on failure, attaches the visible state if available. */
export async function browserStep<T>(
  page: Page,
  description: string,
  action: () => Promise<T>,
): Promise<T> {
  if (!resultsDir) return action();

  return base.step(description, async () => {
    try {
      return await action();
    } catch (error) {
      try {
        const screenshot = await page.screenshot({ timeout: 2000 });
        // Emit an attachment step so the Allure adapter associates it with this action.
        await base.info().attach("Screenshot at failed action", {
          body: screenshot,
          contentType: "image/png",
        });
      } catch {
        // A closed page or unavailable screenshot must preserve the action error.
      }
      throw error;
    }
  });
}

/** Identifies same-origin catalog reads using a URL stripped of query and product data. */
function safeRequestUrl(request: Request, storefrontOrigin?: string) {
  if (
    !["GET", "POST"].includes(request.method()) ||
    request.resourceType() !== "fetch"
  ) {
    return undefined;
  }

  const { origin, hostname, protocol, pathname } = new URL(request.url());
  if (origin !== storefrontOrigin) {
    // The development proxy binds a loopback port chosen by the OS.
    if (
      hostname !== "127.0.0.1" ||
      protocol !== "http:" ||
      request.serviceWorker()
    ) {
      return undefined;
    }
    if (!request.frame().url().startsWith(`${origin}/`)) return undefined;
  }

  if (
    pathname === "/api/v1/products" ||
    pathname === "/api/v1/home/banner" ||
    pathname === "/api/v1/home/bestsellers" ||
    pathname === "/api/v1/home/deals"
  ) {
    return `${origin}${pathname}`;
  }
  if (/^\/api\/v1\/products\/[^/]+$/.test(pathname)) {
    return `${origin}/api/v1/products/:slug`;
  }
  if (
    [
      "/api/v1/auth/register",
      "/api/v1/auth/login",
      "/api/v1/auth/logout",
      "/api/v1/auth/me",
      "/api/v1/cart/quote",
      "/api/v1/checkout",
      "/api/v1/orders",
    ].includes(pathname)
  ) {
    return `${origin}${pathname}`;
  }
  if (/^\/api\/v1\/orders\/\d+$/.test(pathname)) {
    return `${origin}/api/v1/orders/:id`;
  }
  return undefined;
}

/** Extracts counts from a catalog response without retaining product or seller data. */
function summarizePayload(payload: unknown): ApiExchange["summary"] {
  if (!payload || typeof payload !== "object") return undefined;
  if ("items" in payload && Array.isArray(payload.items)) {
    return { itemCount: payload.items.length };
  }
  if ("offers" in payload && Array.isArray(payload.offers)) {
    return { offerCount: payload.offers.length };
  }
  if ("orderId" in payload && typeof payload.orderId === "number") {
    return { orderCreated: true };
  }
  if ("email" in payload && "id" in payload) {
    return { authenticated: true };
  }
  if ("code" in payload && typeof payload.code === "string") {
    const allowed = new Set([
      "account_exists",
      "forbidden_origin",
      "idempotency_conflict",
      "invalid_credentials",
      "invalid_request",
      "offer_unavailable",
      "order_not_found",
      "payment_declined",
      "price_changed",
      "purchase_unavailable",
      "rate_limited",
      "sign_in_required",
    ]);
    return {
      errorCode: allowed.has(payload.code) ? payload.code : "unknown_error",
    };
  }
  return undefined;
}

/** Exposes the sanitized exchanges as a downloadable HAR 1.2 log. */
function createHar(exchanges: ApiExchange[]) {
  return JSON.stringify({
    log: {
      version: "1.2",
      creator: { name: "Marketplace Playwright", version: "1" },
      entries: exchanges.map((exchange) => {
        const time = exchange.durationMs ?? 0;
        const text = exchange.summary
          ? JSON.stringify(exchange.summary)
          : undefined;
        return {
          startedDateTime: new Date(exchange.startedAt).toISOString(),
          time,
          request: {
            method: exchange.method,
            url: exchange.url,
            httpVersion: "",
            cookies: [],
            headers: [],
            queryString: [],
            headersSize: -1,
            bodySize: 0,
          },
          response: {
            status: exchange.status ?? 0,
            statusText: "",
            httpVersion: "",
            cookies: [],
            headers: exchange.contentType
              ? [{ name: "Content-Type", value: exchange.contentType }]
              : [],
            content: {
              size: Buffer.byteLength(text ?? ""),
              mimeType: exchange.contentType ?? "application/octet-stream",
              text,
            },
            redirectURL: "",
            headersSize: -1,
            bodySize: -1,
          },
          cache: {},
          timings: { send: 0, wait: time, receive: 0 },
          _failed: exchange.failed,
        };
      }),
    },
  });
}

/** Supplies a browser context that can collect API evidence from every scenario tab. */
export const test = base.extend({
  /** Observes the existing context and saves sanitized evidence before Playwright closes it. */
  context: async ({ context, baseURL }, use, testInfo) => {
    await collectBrowserCoverage(context);
    if (!resultsDir && !diagnosticsDir) {
      await use(context);
      await Promise.all(context.pages().map(savePageCoverage));
      return;
    }

    const origin = baseURL && new URL(baseURL).origin;

    // Conceal credentials and issued keys in failure screenshots, video, and context snapshots.
    await context.addInitScript(() => {
      const conceal = () => {
        const style = document.createElement("style");
        style.textContent = `
          input[type="email"], input[type="password"], [data-sensitive] {
            -webkit-text-security: disc !important;
            color: transparent !important;
            text-shadow: 0 0 0 #e0d5f2 !important;
          }
        `;
        document.head.append(style);
      };
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", conceal, { once: true });
      } else {
        conceal();
      }
    });
    const exchanges = new Map<Request, ApiExchange>();
    const summaries: Promise<void>[] = [];

    // Register the observers before any scenario opens a page.
    context.on("request", (request) => {
      const url = safeRequestUrl(request, origin);
      if (url)
        exchanges.set(request, {
          method: request.method() as "GET" | "POST",
          url,
          startedAt: Date.now(),
        });
    });
    context.on("requestfinished", (request) => {
      const exchange = exchanges.get(request);
      if (!exchange) return;

      exchange.durationMs = Date.now() - exchange.startedAt;
      summaries.push(
        (async () => {
          const response = await request.response().catch(() => null);
          if (!response) return;

          exchange.status = response.status();
          const mimeType = response.headers()["content-type"]?.split(";")[0];
          if (mimeType?.trim().toLowerCase() === "application/json") {
            exchange.contentType = "application/json";
            exchange.summary = summarizePayload(
              await response.json().catch(() => undefined),
            );
          }
        })(),
      );
    });
    context.on("requestfailed", (request) => {
      const exchange = exchanges.get(request);
      if (exchange) {
        exchange.durationMs = Date.now() - exchange.startedAt;
        exchange.failed = true;
      }
    });

    await use(context);
    await Promise.all(context.pages().map(savePageCoverage));

    // Finish response summaries and retain the evidence for the entire test attempt.
    await Promise.all(summaries);
    const records = [...exchanges.values()];
    if (diagnosticsDir) {
      await mkdir(diagnosticsDir, { recursive: true });
      const attempt = `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`;
      const lines = records.map(
        (record) =>
          JSON.stringify({ test: testInfo.titlePath, ...record }) + "\n",
      );
      await writeFile(
        join(diagnosticsDir, `playwright-${attempt}.jsonl`),
        lines.join(""),
      );
    }
    if (
      resultsDir &&
      (testInfo.status === "failed" || testInfo.status === "timedOut")
    ) {
      // The HAR describes the failed attempt as a whole, including completed actions.
      testInfo.attachments.push({
        name: "Sanitized network HAR",
        body: Buffer.from(createHar(records)),
        contentType: "application/har+json",
      });
    }
  },
});
