import { extractFile } from "./extract";

declare const self: Worker;

self.onmessage = (
  evt: MessageEvent<{
    relPath: string;
    content: string;
    artifactPaths: string[];
  }>,
) => {
  try {
    const { relPath, content, artifactPaths } = evt.data;
    const extraction = extractFile(relPath, content, artifactPaths);
    self.postMessage({ ok: true, extraction });
  } catch (err) {
    self.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
