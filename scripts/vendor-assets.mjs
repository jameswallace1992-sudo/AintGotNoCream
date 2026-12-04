import { cp, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const directory = name => dirname(require.resolve(`${name}/package.json`));
const pdf = directory("pdfjs-dist");
const ocr = directory("tesseract.js");
const core = directory("tesseract.js-core");
const english = directory("@tesseract.js-data/eng");
await mkdir("public/vendor/pdf", { recursive: true });
await mkdir("public/vendor/ocr", { recursive: true });
await Promise.all([
  cp(join(pdf, "build/pdf.worker.min.mjs"), "public/vendor/pdf/pdf.worker.min.mjs"),
  cp(join(pdf, "cmaps"), "public/vendor/pdf/cmaps", { recursive: true }),
  cp(join(pdf, "standard_fonts"), "public/vendor/pdf/fonts", { recursive: true }),
  cp(join(pdf, "wasm"), "public/vendor/pdf/wasm", { recursive: true }),
  cp(join(pdf, "LICENSE"), "public/vendor/pdf/LICENSE"),
  cp(join(ocr, "dist/worker.min.js"), "public/vendor/ocr/worker.min.js"),
  cp(join(ocr, "LICENSE.md"), "public/vendor/ocr/LICENSE.md"),
  cp(join(english, "4.0.0_best_int/eng.traineddata.gz"), "public/vendor/ocr/eng.traineddata.gz"),
  ...["lstm", "simd-lstm", "relaxedsimd-lstm"].flatMap(mode =>
    [".wasm", ".wasm.js"].map(extension => {
      const file = `tesseract-core-${mode}${extension}`;
      return cp(join(core, file), join("public/vendor/ocr", file));
    })
  ),
]);
