import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { runExpirySweep } from "@/lib/expiry";
import { acceptOffer, collectAction, deliverAction, declineOfferAction } from "./actions";

const FACTOR_KEYS = ["distance", "timing", "quantity", "urgency"] as const;
type FactorKey = (typeof FACTOR_KEYS)[number];

const FACTOR_LABELS: Record<FactorKey, string> = {
  distance: "Distance",
  timing: "Timing",
  quantity: "Quantity fit",
  urgency: "Urgency",
};

interface FactorScore {
  score: number;
  max: number;
}

type FactorBreakdown = Partial<Record<FactorKey, FactorScore>>;

function isFactorScore(value: unknown): value is FactorScore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.score === "number" && typeof candidate.max === "number";
}

/** Parses Match.breakdownJson. Returns null when it is malformed or incomplete. */
function parseBreakdown(json: string): FactorBreakdown | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const factors: FactorBreakdown = {};
  for (const key of FACTOR_KEYS) {
    const entry = record[key];
    if (!isFactorScore(entry)) {
      return null;
    }
    factors[key] = entry;
  }
  return factors;
}

function formatDateTime(date: Date): string {
  return `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900">{value}</dd>
    </div>
  );
}

function BreakdownTable({ breakdown }: { breakdown: FactorBreakdown }) {
  return (
    <table className="w-full text-left text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-slate-500">
          <th className="py-2 font-medium">Factor</th>
          <th className="py-2 text-right font-medium">Points</th>
        </tr>
      </thead>
      <tbody>
        {FACTOR_KEYS.map((key) => {
          const factor = breakdown[key];
          if (!factor) {
            return null;
          }
          return (
            <tr key={key} className="border-b border-slate-100">
              <td className="py-2 text-slate-700">{FACTOR_LABELS[key]}</td>
              <td className="py-2 text-right font-mono text-slate-900">
                {factor.score.toFixed(1)} / {factor.max}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function NotificationList({
  notifications,
}: {
  notifications: Array<{ id: string; message: string; createdAt: Date }>;
}) {
  if (notifications.length === 0) {
    return <p className="text-sm text-slate-500">No notifications yet.</p>;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {notifications.map((notification) => (
        <li key={notification.id} className="py-3">
          <p className="text-sm text-slate-900">{notification.message}</p>
          <p className="mt-1 text-xs text-slate-500">
            {formatDateTime(notification.createdAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function ReceiverOfferPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading offer…</p>}>
      <ReceiverOffer params={params} />
    </Suspense>
  );
}

async function ReceiverOffer({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSession();
  if (!session || session.role !== "RECEIVER" || session.recordId !== id) {
    redirect("/login");
  }

  await runExpirySweep();

  const receiver = await prisma.receiver.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!receiver) {
    notFound();
  }

  const [donations, notifications] = await Promise.all([
    prisma.foodDonation.findMany({
      where: {
        currentReceiverId: id,
        status: { in: ["OFFERED", "CLAIMED", "COLLECTED", "DELIVERED"] },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.notification.findMany({
      where: { recipientType: "RECEIVER", receiverId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, message: true, createdAt: true },
    }),
  ]);

  // Match lookup is per donation: only OFFERED donations have a match to show.
  const entries = await Promise.all(
    donations.map(async (donation) => {
      const match =
        donation.status === "OFFERED"
          ? await prisma.match.findFirst({
              where: { listingId: donation.id, receiverId: id, eligible: true },
              orderBy: { computedAt: "desc" },
            })
          : null;
      const breakdown = match ? parseBreakdown(match.breakdownJson) : null;
      return { donation, match, breakdown };
    })
  );

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">Rescue Surplus</p>
          <h1 className="text-2xl font-semibold text-slate-900">{receiver.name}</h1>
        </header>

        {entries.length === 0 ? (
          <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm text-slate-700">No active donation</p>
          </section>
        ) : (
          entries.map(({ donation, match, breakdown }) => (
            <section
              key={donation.id}
              className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-slate-900">
                  {donation.status === "OFFERED" ? "Donation offered to you" : "Your active donation"}
                </h2>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200">
                  {donation.status}
                </span>
              </div>

              <dl className="mt-4 flex flex-col gap-3">
                <InfoRow label="Food type" value={donation.foodType} />
                <InfoRow label="Quantity" value={`${donation.quantityKg} kg`} />
                <InfoRow label="Pick up by" value={formatDateTime(donation.pickupByAt)} />
                <InfoRow
                  label="Claim deadline"
                  value={
                    donation.claimDeadlineAt
                      ? formatDateTime(donation.claimDeadlineAt)
                      : "Not set"
                  }
                />
                <InfoRow label="Storage" value={donation.storageRequirement} />
                <InfoRow
                  label="Allergens"
                  value={donation.allergens.trim() === "" ? "None listed" : donation.allergens}
                />
              </dl>

              <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
                This platform connects donors and receivers; it does not certify food safety.
                Check storage and time limits before collecting.
              </p>

              {donation.status === "OFFERED" ? (
                <div className="mt-6 border-t border-slate-200 pt-6">
                  <h3 className="text-base font-semibold text-slate-900">Why this match</h3>
                  {match ? (
                    <>
                      <p className="mt-2 text-sm text-slate-700">
                        Match score out of 100:{" "}
                        <span className="font-semibold text-slate-900">
                          {match.totalScore.toFixed(1)}
                        </span>
                      </p>
                      <p className="mt-2 text-sm text-slate-600">{match.explanation}</p>
                      <div className="mt-4">
                        {breakdown ? (
                          <BreakdownTable breakdown={breakdown} />
                        ) : (
                          <p className="text-sm text-slate-500">Breakdown unavailable</p>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-slate-500">Match details unavailable.</p>
                  )}
                </div>
              ) : null}

              {donation.status === "OFFERED" && match ? (
                <div className="mt-6 flex gap-3">
                  <form action={acceptOffer}>
                    <input type="hidden" name="listingId" value={donation.id} />
                    <input type="hidden" name="receiverId" value={id} />
                    <input type="hidden" name="runId" value={match.runId} />
                    <button
                      type="submit"
                      className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                    >
                      Accept donation
                    </button>
                  </form>
                  <form action={declineOfferAction}>
                    <input type="hidden" name="listingId" value={donation.id} />
                    <input type="hidden" name="receiverId" value={id} />
                    <input type="hidden" name="runId" value={match.runId} />
                    <button
                      type="submit"
                      className="rounded-md bg-white px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
                    >
                      Decline
                    </button>
                  </form>
                </div>
              ) : null}

              {donation.status === "CLAIMED" ? (
                <form action={collectAction} className="mt-6">
                  <input type="hidden" name="listingId" value={donation.id} />
                  <input type="hidden" name="receiverId" value={id} />
                  <button
                    type="submit"
                    className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                  >
                    Confirm collection
                  </button>
                </form>
              ) : null}

              {donation.status === "COLLECTED" ? (
                <form action={deliverAction} className="mt-6">
                  <input type="hidden" name="listingId" value={donation.id} />
                  <input type="hidden" name="receiverId" value={id} />
                  <button
                    type="submit"
                    className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                  >
                    Confirm delivery
                  </button>
                </form>
              ) : null}

              {donation.status === "DELIVERED" ? (
                <p className="mt-6 text-sm font-medium text-emerald-700">Delivered</p>
              ) : null}
            </section>
          ))
        )}

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">Recent notifications</h2>
          <div className="mt-3">
            <NotificationList notifications={notifications} />
          </div>
        </section>
      </div>
    </main>
  );
}

