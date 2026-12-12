import { FileTextIcon, PlusIcon, ReceiptIcon, SignOutIcon, SquaresFourIcon } from "@phosphor-icons/react/ssr";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BatchDashboard } from "@/components/BatchDashboard";
import { BatchHistory, OverviewTotals } from "@/components/BatchHistory";
import { Logo } from "@/components/Logo";
import { UploadPanel } from "@/components/UploadPanel";
import { accountOwnerId, getCurrentUser } from "@/lib/auth";
import { getBatchByToken, listOwnedBatches } from "@/lib/db";
import { getCatalogLeaseRates } from "@/lib/stripe";

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string | string[]; view?: string | string[] }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ownerId = accountOwnerId(user.id);
  const query = await searchParams;
  const token = firstValue(query.batch);
  const requestedView = firstValue(query.view);
  const view = requestedView === "invoices" ? "invoices"
    : token || requestedView === "abstract" ? "abstract" : "overview";
  if (token && view === "abstract" && getBatchByToken(token)?.ownerId !== ownerId) notFound();
  const batches = !token || view === "invoices" ? listOwnedBatches(ownerId, undefined) : [];
  const catalogRates = !token && view !== "invoices"
    ? await getCatalogLeaseRates().catch(() => null)
    : null;

  return (
    <div className="dashboardPage">
      <aside className="sidebar">
        <div className="sidebarBrand"><Logo /></div>
        <nav aria-label="Main navigation">
          <Link
            href="/"
            className="sidebarLink"
            aria-current={view === "overview" ? "page" : undefined}
            prefetch={false}
          >
            <SquaresFourIcon className="sidebarIcon" size={19} aria-hidden="true" />
            Overview
          </Link>
          <Link
            href={{ pathname: "/", query: token ? { batch: token } : { view: "abstract" } }}
            className="sidebarLink"
            aria-current={view === "abstract" ? "page" : undefined}
            prefetch={false}
          >
            <FileTextIcon className="sidebarIcon" size={19} aria-hidden="true" />
            Abstract Lease
          </Link>
          <Link
            href="/?view=invoices"
            className="sidebarLink"
            aria-current={view === "invoices" ? "page" : undefined}
            prefetch={false}
          >
            <ReceiptIcon className="sidebarIcon" size={19} aria-hidden="true" />
            Invoices
          </Link>
        </nav>
        <form action="/api/auth/logout" method="post" className="sidebarAccount">
          <span>{user.email}</span>
          <button type="submit" className="textButton">
            <SignOutIcon size={17} aria-hidden="true" />
            Sign out
          </button>
        </form>
      </aside>

      <div className="dashboardWorkspace">
        <main className="shell dashboardShell">
          <div className="dashboardHeading">
            <div>
              <h1>{view === "invoices" ? "Invoices" : view === "abstract" ? "Abstract lease" : "Lease dashboard"}</h1>
              <p>{view === "invoices" ? "Review each batch and open its paid Stripe invoice."
                : "Upload lease PDFs and track your results and spending."}</p>
            </div>
            {(token || view === "invoices") && (
              <Link href="/?view=abstract" className="primaryButton newBatchButton">
                <PlusIcon size={17} aria-hidden="true" />
                Start another batch
              </Link>
            )}
          </div>

          {view === "overview" && <OverviewTotals batches={batches} />}
          {view === "invoices" ? (
            <BatchHistory batches={batches} />
          ) : token ? (
            <BatchDashboard key={token} token={token} />
          ) : (
            <div className="batchGrid">
              {catalogRates ? <UploadPanel catalogRates={catalogRates} />
                : <p className="paymentCard">Stripe pricing is temporarily unavailable. Refresh to try again.</p>}
              <section className="paymentCard emptyBatch">
                <h2>{batches.length ? "Latest batch" : "Batch status"}</h2>
                <div className="emptyBatchState">
                  {batches.length ? (
                    <>
                      <strong>{batches[0].fileCount} {batches[0].fileCount === 1 ? "PDF" : "PDFs"} uploaded</strong>
                      <p>{batches[0].passed} passed · {batches[0].failed} failed</p>
                      <Link className="historyLink" href={{ pathname: "/", query: { batch: batches[0].publicToken } }}>View batch</Link>
                    </>
                  ) : (
                    <>
                      <strong>Awaiting upload</strong>
                      <p>Progress and validation results appear here after you authorize a batch.</p>
                    </>
                  )}
                </div>
              </section>
            </div>
          )}
        </main>

        <footer className="footer shell">
          <p>AI-assisted first-pass abstraction. Human review required. Not legal advice.</p>
        </footer>
      </div>
    </div>
  );
}
