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
function isPlainObject(v){
  return !!v&&typeof v==='object'&&!Array.isArray(v);
}
function isValidMonthCostSummary(d){
  if(!isPlainObject(d))return false;
  if(typeof d.windowMs!=='number'||!Number.isFinite(d.windowMs)||d.windowMs<=0)return false;
  if(typeof d.truncated!=='boolean')return false;
  var ce=d.costEstimate;
  if(!isPlainObject(ce))return false;
  if(typeof ce.totalUsd!=='number'||!Number.isFinite(ce.totalUsd)||ce.totalUsd<0)return false;
  if(typeof ce.unpricedRequestCount!=='number'||!Number.isFinite(ce.unpricedRequestCount)||ce.unpricedRequestCount<0)return false;
  if(!isPlainObject(ce.byModel))return false;
  if(!isPlainObject(ce.byProfile))return false;
  var keys=Object.keys(ce.byProfile);
  for(var i=0;i<keys.length;i++){
    var v=ce.byProfile[keys[i]];
    if(!isPlainObject(v))return false;
    if(typeof v.requests!=='number'||!Number.isFinite(v.requests)||v.requests<0)return false;
    if(typeof v.estimatedUsd!=='number'||!Number.isFinite(v.estimatedUsd)||v.estimatedUsd<0)return false;
  }
  return true;
}
function isValidRetention(d){
  if(!isPlainObject(d))return false;
  if(d.kind!=='sqlite'&&d.kind!=='memory')return false;
  if(typeof d.held!=='number'||!Number.isFinite(d.held)||d.held<0)return false;
  if(d.oldestTimestamp!==null&&(typeof d.oldestTimestamp!=='number'||!Number.isFinite(d.oldestTimestamp)))return false;
  if(d.retentionDays!==undefined&&(typeof d.retentionDays!=='number'||!Number.isFinite(d.retentionDays)||d.retentionDays<=0))return false;
  if(d.asOf!==undefined&&(typeof d.asOf!=='number'||!Number.isFinite(d.asOf)))return false;
  return true;
}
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

const evaluatedHelpers = new Function(
  monthCostLabelJs + "\nreturn { describeMonthCostWindow, isValidMonthCostSummary, isValidRetention };",
)() as {
  describeMonthCostWindow: (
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
  isValidMonthCostSummary: (data: unknown) => boolean
  isValidRetention: (data: unknown) => boolean
}

export function isValidMonthCostSummary(data: unknown): boolean {
  return evaluatedHelpers.isValidMonthCostSummary(data)
}

export function isValidRetention(data: unknown): boolean {
  return evaluatedHelpers.isValidRetention(data)
}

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
  return evaluatedHelpers.describeMonthCostWindow(retention, monthSummary, nowMs, loadFailed)
}
