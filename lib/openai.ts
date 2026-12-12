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
Extract a first-pass operational abstract from the supplied commercial lease PDF.
Return only the data defined by the response schema. Set isCommercialLease based on
whether the supplied document establishes a commercial tenancy. Use the stated
document title and summarize material source limitations in scopeNote. The backend
validates the extraction and determines whether it can be billed.

## Core Excel fields

Look for these required fields first. Use the lease, its exhibits, and any supplied
amendments together.

- landlord and tenant: the legal names of the parties, applying any express changes
  in the supplied documents. Keep guarantors and signatories separate from the parties.
- premises: the space the lease covers, including suite, unit, floor, or the full
  property if the lease covers it. Use the official premises description when given.
- expirationDate: the stated lease end date or the supported contractual rule for
  finding it. Preserve the trigger if the date depends on an event that is unconfirmed.
- baseRent: the initial contractual base rent with its currency and payment frequency.
  Include any initial abatement in notes and distinguish base rent from additional charges.

Also extract these existing Excel fields when supported.

- propertyAddress: the leased property's address rather than a party's notice address.
- rentableArea: the rentable area of the premises and its stated unit.
- permittedUse: the use allowed by the lease.
- commencementDate: the start of the lease term. Capture a separate rent commencement
  under criticalDates when the lease states one.
- renewalOption: stated options, their duration, and material notice and rent terms.
- operatingExpenses: how CAM, taxes, insurance, or other operating expenses are allocated.
- securityDeposit: the stated deposit or letter of credit, including currency or form.
  Record an explicit waiver as an extracted term.

## Field statuses and source evidence

Every main field has value, status, page, clause, evidence, and notes.

- extracted: a source-backed term. Keep the lease's currency, unit, and payment basis.
- conditional: a cited rule whose result depends on an unconfirmed event. Preserve the
  rule in value and describe the trigger or limitation in notes.
- review_required: a source-backed field with material ambiguity or interpretation.
  Preserve the cited term and explain the ambiguity in notes.
- couldnt_find: no supported value or rule can be established. Set value to
  "Couldn't find", page to null, and clause and evidence to empty strings. Use notes
  to identify a missing exhibit or an unresolved conflict when applicable.

For populated fields, rent rows, and critical dates, cite a short verbatim excerpt
from the cited page that supports the value or rule. Use physical PDF page numbers
starting at 1 and include the clause identifier when stated. Use an empty string for
notes or clause when there is nothing to add.
Apply an amendment only where it explicitly supersedes the lease. Preserve uncertainty
when the supplied documents do not establish which term applies. Leave unsupported
values missing instead of inferring customary lease terms or future events.

## Rent schedule and critical dates

- In rentSchedule, include each supported base-rent period, including any stated free
  rent or abatement. Use periodStart and periodEnd for dates or relative lease periods,
  and annualBaseRent, monthlyInstallment, and ratePerArea for amounts as strings with
  their currency and basis. Use notes for clear calculations or qualifications. Leave
  individual amount strings empty when unsupported and cite the schedule or clause.
- In criticalDates, include supported events such as lease and rent commencement,
  expiration, rent changes, and option or notice deadlines. Use deadlineOrWindow for
  the date or window and triggerOrRule for the contractual timing rule. Use actionNote
  for the responsible party or required action when stated. Use YYYY-MM-DD for resolved
  calendar dates and preserve the stated rule when a calendar date cannot be determined.
- Return an empty array when the supplied lease supports no entries for that section.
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

