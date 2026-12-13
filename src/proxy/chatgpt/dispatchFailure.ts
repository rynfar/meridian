const FETCH_ERROR_NAMES = ["Error", "TypeError", "AbortError", "TimeoutError"] as const
const FETCH_ERROR_CODES = [
  "ABORT_ERR", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND",
  "EPIPE", "ETIMEDOUT", "UND_ERR_ABORTED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET", "ConnectionRefused", "FailedToOpenSocket",
] as const

export interface ChatGptDispatchDiagnostic {
  readonly errorStage: "fetch"
  readonly errorName?: typeof FETCH_ERROR_NAMES[number]
  readonly errorCode?: typeof FETCH_ERROR_CODES[number]
}

function allowedCode(value: unknown): ChatGptDispatchDiagnostic["errorCode"] {
  if (typeof value !== "object" || value === null || !("code" in value)) return undefined
  const code = value.code
  return FETCH_ERROR_CODES.find(allowed => allowed === code)
}

export function chatGptFetchDiagnostic(error: unknown): ChatGptDispatchDiagnostic {
  const errorStage = "fetch"
  try {
    if (!(error instanceof Error) && !(error instanceof DOMException)) return { errorStage }
    const name = error.name
    const errorName = FETCH_ERROR_NAMES.find(allowed => allowed === name)
    const errorCode = allowedCode(error) ?? allowedCode("cause" in error ? error.cause : undefined)
    return { errorStage, ...(errorName ? { errorName } : {}), ...(errorCode ? { errorCode } : {}) }
  } catch {
    return { errorStage }
  }
}
