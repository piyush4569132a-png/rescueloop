import { Suspense, type ReactElement } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { runExpirySweep } from "@/lib/expiry";

function InfoRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900">{value}</dd>
    </div>
  );
}

/** Returns the part of an actor string before the first colon, e.g. "CATERER:abc" -> "CATERER". */
function actorLabel(actor: string): string {
  const index = actor.indexOf(":");
  return index === -1 ? actor : actor.slice(0, index);
}

export default function CatererStatusPage({
  params,
}: {
  params: Promise<{ listingId: string }>;
}): ReactElement {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <CatererStatus params={params} />
    </Suspense>
  );
}

async function CatererStatus({
  params,
}: {
  params: Promise<{ listingId: string }>;
}): Promise<ReactElement> {
  const { listingId } = await params;

  const [listing, history] = await Promise.all([
    prisma.foodDonation.findUnique({
      where: { id: listingId },
      select: {
        id: true,
        foodType: true,
        quantityKg: true,
        pickupByAt: true,
        storageRequirement: true,
        status: true,
        claimDeadlineAt: true,
        caterer: { select: { id: true, name: true } },
        currentReceiver: { select: { name: true } },
      },
    }),
    prisma.statusHistory.findMany({
      where: { listingId },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: { id: true, toStatus: true, occurredAt: true, actor: true },
    }),
  ]);

  if (!listing) {
    notFound();
  }

  const session = await getSession();
  if (!session || session.role !== "CATERER" || session.recordId !== listing.caterer.id) {
    redirect("/login");
  }

  await runExpirySweep();

  const claimDeadline =
    listing.status === "OFFERED" && listing.claimDeadlineAt
      ? listing.claimDeadlineAt.toISOString()
      : null;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">Rescue Surplus</p>
          <h1 className="text-2xl font-semibold text-slate-900">{listing.caterer.name}</h1>
        </header>

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">Donation status</h2>
            <span className="rounded-full bg-emerald-100 px-4 py-2 text-base font-semibold text-emerald-800 ring-1 ring-emerald-200">
              {listing.status}
            </span>
          </div>

          <dl className="mt-4 flex flex-col gap-3">
            <InfoRow label="Food type" value={listing.foodType} />
            <InfoRow label="Quantity" value={`${listing.quantityKg} kg`} />
            <InfoRow label="Pick up by" value={listing.pickupByAt.toISOString()} />
            <InfoRow label="Storage" value={listing.storageRequirement} />
            <InfoRow
              label="Current receiver"
              value={listing.currentReceiver ? listing.currentReceiver.name : "Not yet assigned"}
            />
            {claimDeadline ? (
              <InfoRow label="Claim deadline" value={claimDeadline} />
            ) : null}
          </dl>

          <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            This platform connects donors and receivers; it does not certify food safety. Check
            storage and time limits before collecting.
          </p>
        </section>

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">Progress</h2>
          {history.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No status changes recorded yet.</p>
          ) : (
            <ol className="mt-3 divide-y divide-slate-100">
              {history.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-1 py-3">
                  <p className="text-sm font-medium text-slate-900">{entry.toStatus}</p>
                  <p className="text-xs text-slate-500">
                    {entry.occurredAt.toISOString()} · {actorLabel(entry.actor)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </main>
  );
}
