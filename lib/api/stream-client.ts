/**
 * Browser-side helper for consuming an NDJSON stream from /api/brief or
 * /api/chat. Yields each parsed line as a JSON object.
 *
 * Usage:
 *   for await (const event of readNdjsonStream(response.body)) {
 *     // event is the parsed JSON object
 *   }
 */

export async function* readNdjsonStream<T = unknown>(
  body: ReadableStream<Uint8Array> | null
): AsyncGenerator<T, void, void> {
  if (!body) return;

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.length > 0) {
          try {
            yield JSON.parse(line) as T;
          } catch {
            // Skip malformed line — server should never emit this; defensive only.
          }
        }
        nl = buffer.indexOf("\n");
      }
    }

    // Flush any trailing line without a final newline.
    const tail = buffer.trim();
    if (tail.length > 0) {
      try {
        yield JSON.parse(tail) as T;
      } catch {
        /* ignore */
      }
    }
  } finally {
    reader.releaseLock();
  }
}
