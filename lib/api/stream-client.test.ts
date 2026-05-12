import { describe, expect, it } from "vitest";
import { readNdjsonStream } from "./stream-client";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(encoder.encode(chunks[i]!));
        i++;
      } else {
        controller.close();
      }
    },
  });
}

async function collect<T>(gen: AsyncGenerator<T, void, void>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

describe("readNdjsonStream", () => {
  it("parses one line at a time", async () => {
    const stream = streamFromChunks(['{"a":1}\n', '{"b":2}\n', '{"c":3}\n']);
    expect(await collect(readNdjsonStream(stream))).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });

  it("handles a line split across multiple chunks", async () => {
    const stream = streamFromChunks(['{"a":', '1}\n{"b":2', "}\n"]);
    expect(await collect(readNdjsonStream(stream))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("yields a trailing line without a final newline", async () => {
    const stream = streamFromChunks(['{"a":1}\n{"b":2}']);
    expect(await collect(readNdjsonStream(stream))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("skips empty lines and malformed JSON without throwing", async () => {
    const stream = streamFromChunks(['{"a":1}\n\nnot-json\n{"b":2}\n']);
    expect(await collect(readNdjsonStream(stream))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("yields nothing if body is null", async () => {
    expect(await collect(readNdjsonStream(null))).toEqual([]);
  });
});
