export const maxFileSize = 4_000_000;
export const bucketName = "event-menus";

export function fileType(bytes: Uint8Array, filename: string) {
  const prefix = (values: number[]) => values.every((byte, index) => bytes[index] === byte);
  if (/\.pdf$/i.test(filename) && prefix([37, 80, 68, 70, 45])) return "application/pdf";
  if (/\.jpe?g$/i.test(filename) && prefix([255, 216, 255])) return "image/jpeg";
  if (/\.png$/i.test(filename) && prefix([137, 80, 78, 71, 13, 10, 26, 10])) return "image/png";
  if (/\.(txt|md)$/i.test(filename) && bytes.length && !bytes.includes(0)) {
    try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return "text/plain"; }
    catch { return null; }
  }
  return null;
}
