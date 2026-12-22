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
