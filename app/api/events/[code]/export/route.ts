import { NextRequest } from "next/server";
import { codeSchema } from "@/lib/model";
import { asText, financialExport, restaurantExport } from "@/lib/exports";
import { asExcel, asPdf } from "@/lib/export-files";
import { authorise, handle, HttpError, rateLimit, snapshot } from "@/lib/server";

export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const code = codeSchema.parse((await params).code);
    await authorise(request, code);
    await rateLimit(request, "export", 40, 900, code);
    const { state } = await snapshot(code);
    const financial = request.nextUrl.searchParams.get("view") === "bill";
    const data = financial ? financialExport(state) : restaurantExport(state);
    const format = request.nextUrl.searchParams.get("format");
    let contents: Uint8Array | string;
    let type: string;
    if (format === "pdf") { contents = new Uint8Array(await asPdf(data)); type = "application/pdf"; }
    else if (format === "xlsx") { contents = new Uint8Array(await asExcel(data)); type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"; }
    else if (format === "txt") { contents = asText(data); type = "text/plain; charset=utf-8"; }
    else throw new HttpError(400, "Choose PDF, Excel or plain text.");
    const filename = `${financial ? "bill" : "restaurant-preorder"}-${code}.${format}`;
    return new Response(contents as BodyInit, { headers: {
      "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store",
    } });
  });
}
