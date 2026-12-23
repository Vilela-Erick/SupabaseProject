# InWU 2.0 — Código fuente de la Edge Function project-designs

Revisión educativa del bloque 4.4.

**Rama de Git** — `feat/project-persistence`

## Estructura de carpetas

```text
supabase/
└── functions/
    └── project-designs/
        ├── index.ts
        └── validate.ts
```

## 1. index.ts

Ruta relativa: `supabase/functions/project-designs/index.ts`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\functions\project-designs\index.ts`

```typescript
import { MAX_BYTES, validateImage } from "./validate.ts";

const bucket = "inwu-project-designs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class Failure extends Error {
  constructor(public status: number, message: string, public code = "DESIGN_ERROR", public details?: unknown) {
    super(message);
  }
}
type Design = {
  id: string; object_path: string; upload_state: string; original_name: string;
  content_type: string; byte_size: number; sha256: string;
  lease_token: string | null; lease_kind: string | null; reservation_expires_at: string;
};
function id(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new Failure(400, "Invalid identifier");
  return value;
}
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
async function boundedBody(request: Request) {
  const limit = MAX_BYTES + 65536;
  const reader = request.body?.getReader();
  if (!reader) throw new Failure(400, "Missing request body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Failure(413, "File exceeds 5 MiB");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Response(new Blob(chunks), { headers: request.headers });
}
function isMissing(status: number, payload: Record<string, unknown>) {
  return status === 404 || (status === 400 && String(payload.statusCode) === "404");
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    if (request.method !== "POST") throw new Failure(405, "Method not allowed");
    const base = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) throw new Failure(401, "Authentication required");
    const auth = await fetch(base + "/auth/v1/user", {
      headers: { apikey: publicKey, Authorization: authorization }, signal: AbortSignal.timeout(15000),
    });
    if (!auth.ok) throw new Failure(401, "Invalid session");
    const user = await auth.json();
    if (user.role !== "authenticated") throw new Failure(401, "Invalid session");
    const owner = id(user.id);
    const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
    const body = await boundedBody(request);
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    const form = multipart ? await body.formData() : null;
    const data = form ? Object.fromEntries(form.entries()) : await body.json();
    if (!data || typeof data !== "object") throw new Failure(400, "Invalid body");
    const project = id(data.project_id);
    const scope = { p_owner: owner, p_project: project };
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const response = await fetch(base + "/rest/v1/rpc/" + name, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ...scope, ...args }), signal: AbortSignal.timeout(20000),
      });
      const value = await response.json();
      if (!response.ok) {
        const status = ({ IW404: 404, IW409: 409, IW422: 400, IW401: 401 } as Record<string, number>)[value.code];
        throw new Failure(status ?? 502, status ? value.message : "Database operation failed", status ? value.code : "DATABASE_ERROR", status ? value.details : undefined);
      }
      return value;
    };
    const objectUrl = (d: Design) => base + "/storage/v1/object/authenticated/" + bucket + "/" + d.object_path;
    const read = async (d: Design): Promise<Uint8Array | null> => {
      const result = await fetch(objectUrl(d), { headers, signal: AbortSignal.timeout(20000) });
      if (result.ok) {
        const bytes = new Uint8Array(await result.arrayBuffer());
        return bytes;
      }
      const error = await result.json().catch(() => ({}));
      if (isMissing(result.status, error)) return null;
      throw new Failure(502, "Storage read failed");
    };
    const erase = async (d: Design) => {
      const result = await fetch(base + "/storage/v1/object/" + bucket, {
        method: "DELETE", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [d.object_path] }), signal: AbortSignal.timeout(20000),
      });
      if (!result.ok) throw new Failure(502, "Storage deletion failed");
      if (await read(d) !== null) throw new Failure(409, "Storage object still exists");
    };
    const valid = (d: Design, bytes: Uint8Array) => validateImage(bytes, d.content_type, d.byte_size, d.sha256);
    const operate = async (designId: string, action: string, file?: File) => {
      if (action === "upload") {
        // Read immutable reservation data under the caller's RLS before taking
        // a lease or decoding untrusted bytes.
        const query = new URLSearchParams({ id: "eq." + designId, project_id: "eq." + project, owner_id: "eq." + owner, select: "*" });
        const result = await fetch(base + "/rest/v1/project_designs?" + query, {
          headers: { apikey: publicKey, Authorization: authorization }, signal: AbortSignal.timeout(15000),
        });
        if (!result.ok) throw new Failure(502, "Reservation read failed");
        const [reservation] = await result.json();
        if (!reservation) throw new Failure(404, "Design not found");
        if (!file || file.name !== reservation.original_name || file.type !== reservation.content_type ||
          !await valid(reservation, new Uint8Array(await file.arrayBuffer()))) throw new Failure(400, "Invalid image or reservation mismatch");
      }
      const d: Design = await rpc("claim_project_design", { p_design: designId, p_action: action });
      const finish = (result: string) => rpc("finish_project_design", {
        p_design: d.id, p_token: d.lease_token, p_result: result,
      });
      if (!d.lease_token) return d;
      let writeAttempted = false;
      try {
        if (d.lease_kind === "delete") {
          await erase(d);
          return await finish("deleted");
        }
        if (action === "upload") {
          // A retry can find a previously uploaded object and confirm it directly.
          if ((await read(d)) === null) {
            writeAttempted = true;
            const response = await fetch(base + "/storage/v1/object/" + bucket + "/" + d.object_path, {
              method: "POST", headers: { ...headers, "Content-Type": d.content_type, "x-upsert": "false" },
              body: file, signal: AbortSignal.timeout(20000),
            });
            if (!response.ok) throw new Failure(502, "Storage upload failed; reconcile the reservation");
          }
        }
        const stored = await read(d);
        if (stored && await valid(d, stored)) return await finish("ready");
        if (stored || Date.parse(d.reservation_expires_at) <= Date.now()) {
          await erase(d);
          const deleted = await finish("deleted");
          if (action === "upload") throw new Failure(409, "Stored bytes failed validation; reserve again");
          return deleted;
        }
        const pending = await finish("retry");
        if (action === "upload") throw new Failure(502, "Stored image unavailable; reconcile the reservation");
        return pending;
      } catch (error) {
        // Keep the lease after an ambiguous write so that recovery quarantines
        // the old operation. A clean validation failure releases its lease.
        if (!writeAttempted) await finish("retry").catch(() => {});
        throw error;
      }
    };
    switch (data.action) {
      case "reserve":
        if (!Number.isSafeInteger(data.byte_size)) throw new Failure(400, "Invalid size");
        if (data.byte_size > MAX_BYTES) throw new Failure(413, "File exceeds 5 MiB");
        return json(await rpc("reserve_project_design", {
          p_request: id(data.request_id), p_name: data.original_name, p_type: data.content_type,
          p_size: data.byte_size, p_sha256: data.sha256,
        }));
      case "upload": {
        const file = data.image;
        if (!(file instanceof File)) throw new Failure(400, "Image required");
        if (file.size > MAX_BYTES) throw new Failure(413, "File exceeds 5 MiB");
        return json(await operate(id(data.design_id), "upload", file));
      }
      case "delete":
      case "reconcile":
        return json(await operate(id(data.design_id), data.action));
      case "delete_draft": {
        if (!Number.isSafeInteger(data.expected_revision) || data.expected_revision < 1) throw new Failure(400, "Invalid revision");
        const discard = await rpc("begin_project_discard", { p_revision: data.expected_revision });
        for (const d of discard.designs) await operate(d.id, "delete");
        if (discard.remaining > discard.designs.length) return json({ project_id: project, deleted: false, pending: true }, 202);
        return json(await rpc("finish_project_discard", {}));
      }
      default: throw new Failure(400, "Invalid action");
    }
  } catch (error) {
    if (error instanceof Failure) return json({ code: error.code, message: error.message, details: error.details }, error.status);
    if (error instanceof SyntaxError || error instanceof TypeError && error.message.includes("form")) return json({ code: "INVALID_BODY" }, 400);
    console.error("Design operation failed:", error instanceof Error ? error.name : "Unknown error");
    return json({ code: "DESIGN_SERVICE_ERROR", message: "Design operation could not be completed" }, 502);
  }
});
```

## 2. validate.ts

Ruta relativa: `supabase/functions/project-designs/validate.ts`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\functions\project-designs\validate.ts`

```typescript
import {
  initializeImageMagick, MagickImage, MagickReadSettings, MagickFormat, ResourceLimits,
} from "npm:@imagemagick/magick-wasm@0.0.47";

export const MAX_BYTES = 5 * 1024 * 1024;
const formats = {
  "image/png": MagickFormat.Png,
  "image/jpeg": MagickFormat.Jpeg,
  "image/webp": MagickFormat.WebP,
};
let initialized: Promise<void> | undefined;

export async function validateImage(bytes: Uint8Array, type: string, expectedSize: number, digest: string) {
  if (bytes.length !== expectedSize || bytes.length < 12 || bytes.length > MAX_BYTES) return false;
  const format = formats[type as keyof typeof formats];
  if (!format) return false;
  const hex = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== digest) return false;

  // Reject misleading signatures, truncation and trailing payloads before decoding.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === "image/png" && (view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(bytes.length - 12) !== 0 ||
    view.getUint32(bytes.length - 8) !== 0x49454e44 || view.getUint32(bytes.length - 4) !== 0xae426082)) return false;
  if (type === "image/jpeg" && (view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9)) return false;
  if (type === "image/webp" && (view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57454250 || view.getUint32(4, true) + 8 !== bytes.length)) return false;

  // Initialize outside the decode catch: an unavailable decoder is a service
  // failure, not evidence that a stored image is corrupt.
  initialized ??= (async () => {
    await initializeImageMagick(await Deno.readFile(new URL("x86/magick.wasm", import.meta.resolve("npm:@imagemagick/magick-wasm@0.0.47"))));
    ResourceLimits.width = 8192n;
    ResourceLimits.height = 8192n;
    ResourceLimits.area = 16777216n;
    ResourceLimits.memory = 100663296n;
    ResourceLimits.disk = 0n;
    ResourceLimits.listLength = 2n;
  })();
  await initialized;
  const image = MagickImage.create();
  let warning = false;
  try {
    image.onWarning = () => { warning = true; };
    const settings = new MagickReadSettings();
    settings.format = format;
    image.read(bytes, settings);
    return !warning && image.width > 0 && image.height > 0 && image.width * image.height <= 16777216;
  } catch {
    return false;
  } finally {
    image.dispose();
  }
}
```
