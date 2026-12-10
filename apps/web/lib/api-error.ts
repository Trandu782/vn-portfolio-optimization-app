/**
 * Pure helpers for turning a FastAPI error response body into a readable message.
 *
 * FastAPI returns `{"detail": "..."}` for `HTTPException` and
 * `{"detail": [{"loc": [...], "msg": "..."}]}` for request validation errors.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatValidationEntry(entry: unknown): string | null {
  if (!isRecord(entry)) return null;
  const msg = typeof entry.msg === "string" ? entry.msg.trim() : "";
  if (!msg) return null;
  const loc = Array.isArray(entry.loc)
    ? entry.loc
        .filter((part) => typeof part === "string" || typeof part === "number")
        .map(String)
        .join(".")
    : "";
  return loc ? `${loc}: ${msg}` : msg;
}

/** Extract the API's error message, falling back to a generic status message. */
export function extractApiErrorDetail(body: unknown, status: number): string {
  const fallback = `API responded with ${status}`;
  if (!isRecord(body)) return fallback;
  const { detail } = body;
  if (typeof detail === "string") {
    return detail.trim() ? detail : fallback;
  }
  if (Array.isArray(detail)) {
    const parts = detail
      .map(formatValidationEntry)
      .filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join("; ") : fallback;
  }
  return fallback;
}

/** Read a failed response's body (if any) and return its error message. */
export async function readApiErrorDetail(response: Response): Promise<string> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Missing or non-JSON body: keep the generic message.
  }
  return extractApiErrorDetail(body, response.status);
}
