import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { getServerEnv } from "@/lib/env";
import { leaseAbstractSchema } from "@/lib/schema";

let client: OpenAI | undefined;

function getClient() {
  if (!client) client = new OpenAI({ apiKey: getServerEnv().OPENAI_API_KEY });
  return client;
}

const extractionInstructions = `
You are a careful commercial lease abstraction analyst. Extract only information supported by
the supplied lease PDF. This is a first-pass operational abstract, not legal advice.

Citation rules:
- PDF page numbers are the physical file-order pages, starting at 1.
- For every populated field, provide a short verbatim evidence excerpt from that exact page.
- Never invent a value, date, amount, clause, or page.
- If a value is absent, set status to "couldnt_find", value to "Couldn't find", page to null,
  and leave clause and evidence empty.
- Use "conditional" where the lease states a rule whose result depends on an event.
- Use "review_required" where a calculation or legal mechanic should be checked by a person.
- Preserve stated amounts and conditional language. Do not guess which later event occurred.
- Rent schedule and critical-date entries must also contain page-level evidence.
- Keep evidence excerpts short enough to match the source text exactly.
`;

export async function extractLeaseFromPdf(filename: string, buffer: Buffer) {
  const env = getServerEnv();
  const response = await getClient().responses.parse({
    model: env.OPENAI_MODEL,
    store: false,
    instructions: extractionInstructions,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_file",
            filename,
            file_data: `data:application/pdf;base64,${buffer.toString("base64")}`,
            detail: "auto",
          },
          {
            type: "input_text",
            text: "Produce the complete structured commercial lease abstract.",
          },
        ],
      },
    ],
    text: {
      format: zodTextFormat(leaseAbstractSchema, "commercial_lease_abstract"),
    },
  });

  if (!response.output_parsed) {
    throw new Error("The model did not return a structured lease abstract.");
  }
  return response.output_parsed;
}

