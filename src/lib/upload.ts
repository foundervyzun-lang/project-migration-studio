import { supabase } from "@/integrations/supabase/client";
import { validateImageFile, validateVideoFile } from "@/lib/sanitize";

/**
 * Direct-to-cloud streaming upload with real-time progress events.
 * Streams the raw File/Blob binary straight to Cloud Storage CDN via signed upload URL
 * without loading video bytes into JS memory (no FileReader/arrayBuffer/canvas re-encoding).
 */
export async function uploadWithProgress(bucket: string, path: string, blob: Blob, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  const problem = blob.type.startsWith("video/") ? validateVideoFile(blob) : blob.type.startsWith("image/") ? validateImageFile(blob) : null;
  if (problem) throw new Error(problem);
  if (signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
  if (!path || path.includes("..") || path.includes("\\") || path.startsWith("/")) {
    throw new Error("invalid_upload_path");
  }
  const signed = await supabase.storage.from(bucket).createSignedUploadUrl(path);
  if (signed.error || !signed.data?.signedUrl) throw signed.error ?? new Error("upload_link_failed");
  const url = signed.data.signedUrl;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", blob.type || "application/octet-stream");
    xhr.setRequestHeader("cache-control", "public, max-age=31536000, immutable");
    xhr.setRequestHeader("x-upsert", "false");
    const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined;
    if (key) xhr.setRequestHeader("apikey", key);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    const abort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    xhr.timeout = 10 * 60 * 1000;
    xhr.onload = () => { cleanup(); xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`upload_failed_${xhr.status}`)); };
    xhr.onerror = () => { cleanup(); reject(new Error("upload_network_error")); };
    xhr.ontimeout = () => { cleanup(); reject(new Error("upload_timeout")); };
    xhr.onabort = () => { cleanup(); reject(new DOMException("Upload cancelled", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { cleanup(); reject(new DOMException("Upload cancelled", "AbortError")); return; }
    xhr.send(blob);
  });
  onProgress(1);
}
