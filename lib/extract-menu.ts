import { fileType, maxFileSize } from "./files";
import { parseMenu, readingOrder, type ParsedMenu } from "./menu-parser";

const maxPages = 12;
const maxPixels = 18_000_000;

async function ocr(source: Blob | HTMLCanvasElement) {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    workerPath: "/vendor/ocr/worker.min.js", corePath: "/vendor/ocr", langPath: "/vendor/ocr", workerBlobURL: false,
  });
  try {
    const result = await worker.recognize(source);
    return result.data.text;
  } finally { await worker.terminate(); }
}

export async function extractMenu(file: File): Promise<ParsedMenu & { text: string }> {
  if (file.size > maxFileSize) throw new Error("Choose a menu smaller than 4 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = fileType(bytes, file.name);
  const warnings: string[] = [];
  let text = "";
  if (type === "text/plain") {
    text = new TextDecoder().decode(bytes);
  } else if (type === "image/jpeg" || type === "image/png") {
    const image = await createImageBitmap(file);
    const pixels = image.width * image.height;
    image.close();
    if (pixels > maxPixels) throw new Error("The image is too large to read. Resize it or paste the menu text.");
    text = await ocr(file);
    warnings.push("Read from an image. Check the spelling, prices and allergen details against the original.");
  } else if (type === "application/pdf") {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf/pdf.worker.min.mjs";
    const loading = pdfjs.getDocument({
      data: bytes, enableXfa: false, maxImageSize: maxPixels,
      standardFontDataUrl: "/vendor/pdf/fonts/", cMapUrl: "/vendor/pdf/cmaps/", cMapPacked: true,
      wasmUrl: "/vendor/pdf/wasm/",
    });
    try {
      const doc = await loading.promise;
      if (doc.numPages > maxPages) warnings.push(`Read the first ${maxPages} pages. Import remaining pages separately.`);
      for (let index = 1; index <= Math.min(doc.numPages, maxPages); index++) {
        const page = await doc.getPage(index);
        const content = await page.getTextContent();
        const fragments = content.items.flatMap(item => "str" in item ? [{
          text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height,
        }] : []);
        if (fragments.map(fragment => fragment.text).join("").trim().length < 45) {
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2, 2200 / Math.max(base.width, base.height)) });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
          try { text += (await ocr(canvas)) + "\n\n"; }
          catch { warnings.push(`Page ${index} could not be read with OCR. Refer to the original.`); }
          if (!warnings.includes("Some pages were scanned. Check OCR results against the original.")) {
            warnings.push("Some pages were scanned. Check OCR results against the original.");
          }
        } else text += readingOrder(fragments, page.getViewport({ scale: 1 }).width) + "\n\n";
        page.cleanup();
      }
    } finally { await loading.destroy(); }
  } else throw new Error("Choose a valid PDF, JPG, PNG or UTF-8 text file.");
  text = text.slice(0, 80_000);
  const parsed = parseMenu(text);
  return { text, items: parsed.items, warnings: [...warnings, ...parsed.warnings].slice(0, 20) };
}
