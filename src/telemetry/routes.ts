/**
 * Telemetry API routes.
 *
 * GET /telemetry            — HTML dashboard
 * GET /telemetry/requests   — Recent request metrics (JSON)
 * GET /telemetry/summary    — Aggregate statistics (JSON)
 * GET /telemetry/timeseries — Per-bucket requests, tokens, latency, cost (JSON)
 * GET /telemetry/logs       — Diagnostic logs (JSON)
 */

import { Hono } from "hono"
import { telemetryStore, diagnosticLog } from "./index"
import { dashboardHtml } from "./dashboard"
import { iconResponse } from "./icon"
import { withSavedLayout } from "./pageLayout"
import type { SessionTreeSummary } from "./types"
import { collapseRouteChains, summarizeRoutes } from "./routeChain"
import { buildTimeseries, parseTimeseriesQuery, TIMESERIES_MAX_ROWS } from "./timeseries"
import { getPricingOverrides } from "./pricingStore"

/** Upper bound on the rows one /routes tally reads, matching the memory
 *  store's ring capacity so a window inside it is covered exactly. */
const ROUTE_SUMMARY_MAX_ROWS = 1000

export interface TelemetryRouteDeps {
  /**
   * Live session-tree cancellation counters, injected by the proxy so this
   * module keeps depending only on the telemetry store. Optional: embedders and
   * unit tests mount the routes standalone and simply get no `sessionTree`.
   */
  getSessionTree?: () => SessionTreeSummary
}

export function createTelemetryRoutes(deps: TelemetryRouteDeps = {}) {
  const routes = new Hono()

  // Dashboard
  routes.get("/", (c) => {
    return c.html(withSavedLayout(dashboardHtml))
  })

  // Favicon
  routes.get("/icon.svg", (c) => iconResponse() ?? c.notFound())

  // Recent requests
  routes.get("/requests", (c) => {
    const limit = Number.parseInt(c.req.query("limit") || "50", 10)
    const since = c.req.query("since") ? Number.parseInt(c.req.query("since")!, 10) : undefined
    const model = c.req.query("model") || undefined

    const requests = telemetryStore.getRecent({
      limit: Math.min(limit, 500),
      since,
      model,
    })

    // Priority failover writes one row per account attempted; fold them back
    // into one row per client request, carrying the chain. `?hops=1` opts out
    // and returns the raw attempts.
    if (c.req.query("hops") === "1") return c.json(requests)
    return c.json(collapseRouteChains(requests))
  })

  // Where the window's requests went, and which accounts refused them.
  // Same store read and the same fold the requests view uses — a failover is
  // one request here, not one per account it tried.
  routes.get("/routes", (c) => {
    const raw = Number.parseInt(c.req.query("window") || "3600000", 10)
    const windowMs = Number.isFinite(raw) && raw > 0 ? raw : 3600000
    const metrics = telemetryStore.getRecent({ limit: ROUTE_SUMMARY_MAX_ROWS, since: Date.now() - windowMs })
    return c.json({ windowMs, ...summarizeRoutes(collapseRouteChains(metrics)) })
  })

  // What the store holds and for how long, so the page can say which of its
  // offered windows it can actually cover.
  routes.get("/retention", (c) => {
    return c.json({ ...telemetryStore.describe(), asOf: Date.now() })
  })

  // Aggregate summary
  routes.get("/summary", (c) => {
    const rawWindow = Number.parseInt(c.req.query("window") || "3600000", 10) // default 1 hour
    const windowMs = Number.isFinite(rawWindow) && rawWindow > 0 ? rawWindow : 3600000

    if (c.req.query("view") === "cost") {
      try {
        if (telemetryStore.summarizeCost) {
          return c.json(telemetryStore.summarizeCost(windowMs))
        }
        const summary = telemetryStore.summarize(windowMs)
        return c.json({
          windowMs: summary.windowMs,
          truncated: summary.truncated,
          costEstimate: summary.costEstimate,
        })
      } catch {
        return c.json({ error: "telemetry summary unavailable" }, 503)
      }
    }

    const summary = telemetryStore.summarize(windowMs)
    const sessionTree = deps.getSessionTree?.()
    return c.json(sessionTree ? { ...summary, sessionTree } : summary)
  })

  // Bucketed history over [start, end). Raw rows, not collapsed chains, so
  // the buckets sum to /summary's totals for the same range.
  routes.get("/timeseries", (c) => {
    const now = Date.now()
    const parsed = parseTimeseriesQuery({
      start: c.req.query("start"),
      end: c.req.query("end"),
      window: c.req.query("window"),
      bucket: c.req.query("bucket"),
    }, now)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    const { range } = parsed
    const rows = telemetryStore.getRecent({ limit: TIMESERIES_MAX_ROWS, since: range.start, until: range.end })
    return c.json(buildTimeseries(rows, range, {
      limitReached: rows.length >= TIMESERIES_MAX_ROWS,
      retention: telemetryStore.describe(),
      now,
    }, getPricingOverrides()))
  })

  // Diagnostic logs
  routes.get("/logs", (c) => {
    const limit = Number.parseInt(c.req.query("limit") || "100", 10)
    const since = c.req.query("since") ? Number.parseInt(c.req.query("since")!, 10) : undefined
    const category = c.req.query("category") || undefined

    const logs = diagnosticLog.getRecent({
      limit: Math.min(limit, 500),
      since,
      category,
    })

    return c.json(logs)
  })

  return routes
}
