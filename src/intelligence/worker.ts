import { extractFile, type FileExtraction } from "./extract";

/**
 * Crash-isolated extraction wrapper with per-file size guard and optional
 * worker timeout so pathological or malformed files can never stall indexing.
 */
export interface SafeExtractResult {
  extraction: FileExtraction | null;
  skippedReason?: string;
}

const DEFAULT_MAX_BYTES = 1_500_000;

export function extractFileSafely(
  relPath: string,
  content: string,
  artifactPaths: string[] = [],
  options: { maxBytes?: number } = {},
): SafeExtractResult {
  const limit = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (Buffer.byteLength(content, "utf8") > limit) {
    return {
      extraction: null,
      skippedReason: `exceeds ${limit} bytes`,
    };
  }
  try {
    const extraction = extractFile(relPath, content, artifactPaths);
    return { extraction };
  } catch (err) {
    return {
      extraction: null,
      skippedReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Runs extraction inside an isolated Bun Worker with a hard timeout when
 * `crashIsolation` is explicitly requested (e.g., untrusted/corrupt files).
 */
export async function extractFileIsolated(
  relPath: string,
  content: string,
  artifactPaths: string[] = [],
  timeoutMs = 4_000,
): Promise<SafeExtractResult> {
  if (Buffer.byteLength(content, "utf8") > DEFAULT_MAX_BYTES) {
    return {
      extraction: null,
      skippedReason: `exceeds ${DEFAULT_MAX_BYTES} bytes`,
    };
  }
  // Inline worker bootstrap keeps single-file `bun build --compile` binaries self-contained.
  // Fall back to direct safe extraction when running in bundled contexts where relative module URLs are virtual.
  if (typeof Worker === "undefined") {
    return extractFileSafely(relPath, content, artifactPaths);
  }
  try {
    const workerUrl = new URL("./worker-entry.ts", import.meta.url);
    return await new Promise<SafeExtractResult>((resolvePromise) => {
      let settled = false;
      const worker = new Worker(workerUrl.href);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          worker.terminate();
        } catch {}
        resolvePromise({
          extraction: null,
          skippedReason: `extraction timed out after ${timeoutMs}ms`,
        });
      }, timeoutMs);

      worker.onmessage = (evt: MessageEvent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          worker.terminate();
        } catch {}
        const data = evt.data as {
          ok: boolean;
          extraction?: FileExtraction;
          error?: string;
        };
        if (data?.ok && data.extraction) {
          resolvePromise({ extraction: data.extraction });
        } else {
          resolvePromise({
            extraction: null,
            skippedReason: data?.error ?? "worker extraction failed",
          });
        }
      };

      worker.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          worker.terminate();
        } catch {}
        // Fall back to in-process guarded extraction when worker entry cannot be loaded (e.g. single-file bundle)
        resolvePromise(extractFileSafely(relPath, content, artifactPaths));
      };

      worker.postMessage({ relPath, content, artifactPaths });
    });
  } catch {
    return extractFileSafely(relPath, content, artifactPaths);
  }
}
