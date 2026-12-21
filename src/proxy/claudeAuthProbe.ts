import { z } from "zod"
import { classifyConnectionFailure, type ConnectionFailureKind } from "./upstreamReachability"

const authStatusPayload = z.looseObject({ loggedIn: z.boolean() })

type UnverifiedAuthProbe = {
  readonly kind: "unverified"
  readonly reason: string
  readonly connectionFailure?: ConnectionFailureKind
}

export type ClaudeAuthProbe = UnverifiedAuthProbe | {
  readonly kind: "verified"
  readonly status: { readonly loggedIn: boolean; readonly email?: string; readonly subscriptionType?: string }
  readonly payload: z.infer<typeof authStatusPayload>
}

export function readClaudeAuthStatus(exitCode: number, stdout: string, stderr: string): ClaudeAuthProbe {
  const connectionFailure = classifyConnectionFailure(stderr) ?? classifyConnectionFailure(stdout)
  if (connectionFailure) {
    return { kind: "unverified", reason: `provider connection failure (${connectionFailure})`, connectionFailure }
  }

  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return { kind: "unverified", reason: exitCode === 0
      ? "`claude auth status` answered with output that is not JSON"
      : `\`claude auth status\` exited with code ${exitCode}` }
  }
  const answer = authStatusPayload.safeParse(raw)
  if (exitCode !== 0 && !(exitCode === 1 && answer.success && !answer.data.loggedIn)) {
    const reported = answer.success ? ` reporting loggedIn: ${answer.data.loggedIn}` : ""
    return { kind: "unverified", reason: `\`claude auth status\` exited with code ${exitCode}${reported}` }
  }
  if (!answer.success) return { kind: "unverified", reason: "`claude auth status` did not report a boolean loggedIn" }
  const { loggedIn, email, subscriptionType } = answer.data
  return {
    kind: "verified",
    payload: answer.data,
    status: {
      loggedIn,
      ...(typeof email === "string" ? { email } : {}),
      ...(typeof subscriptionType === "string" ? { subscriptionType } : {}),
    },
  }
}
