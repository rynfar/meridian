/**
 * Completeness and failure-state classification for the home page's 30-day
 * account cost estimate.
 *
 * Ships the exact browser source (same pattern as profileCardStatus.ts and
 * profileFacts.ts) so unit tests execute the code `/` actually runs.
 */

export const MONTH_WINDOW_MS = 30 * 86_400_000

export interface MonthCostWindowStatus {
  available: boolean
  partial: boolean
  stale: boolean
  label: string
}

export const monthCostLabelJs = `
var MONTH_WINDOW_MS=${MONTH_WINDOW_MS};
function describeMonthCostWindow(retention,monthSummary,nowMs,loadFailed){
  if(!monthSummary){
    return {available:false,partial:true,stale:false,label:'30d cost unavailable'};
  }
  var refNow=(retention&&typeof retention.asOf==='number')?retention.asOf:nowMs;
  var complete=!!retention
    &&retention.kind==='sqlite'
    &&typeof retention.retentionDays==='number'
    &&retention.retentionDays>=30
    &&typeof retention.oldestTimestamp==='number'
    &&(refNow-retention.oldestTimestamp)>=MONTH_WINDOW_MS
    &&monthSummary.truncated!==true;
  var stale=!!loadFailed;
  var label=complete?'30d':'30d \\u00b7 partial';
  if(stale)label+=' \\u00b7 stale';
  return {available:true,partial:!complete,stale:stale,label:label};
}
`

const evaluatedDescribe = new Function(
  monthCostLabelJs + "\nreturn describeMonthCostWindow;",
)() as (
  retention: {
    kind?: string
    retentionDays?: number | null
    oldestTimestamp?: number | null
    asOf?: number | null
  } | null | undefined,
  monthSummary: { truncated?: boolean | null } | null | undefined,
  nowMs: number,
  loadFailed: boolean,
) => MonthCostWindowStatus

export function describeMonthCostWindow(
  retention: {
    kind?: string
    retentionDays?: number | null
    oldestTimestamp?: number | null
    asOf?: number | null
  } | null | undefined,
  monthSummary: { truncated?: boolean | null } | null | undefined,
  nowMs: number,
  loadFailed: boolean = false,
): MonthCostWindowStatus {
  return evaluatedDescribe(retention, monthSummary, nowMs, loadFailed)
}
