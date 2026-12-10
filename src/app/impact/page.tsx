import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import {
  IMPACT_ASSUMPTIONS,
  computeImpact,
  recentDelivered,
  type ActiveStatus,
  type ImpactDonationInput,
  type ImpactSummary,
  type RecentDonationInput,
} from "@/lib/impact";

const ACTIVE_STATUS_ORDER: readonly ActiveStatus[] = [
  "POSTED",
  "OFFERED",
  "CLAIMED",
  "COLLECTED",
];

const RECENT_LIMIT = 10;

function formatKg(value: number): string {
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg`;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function KpiCard({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-semibold text-slate-900">{value}</p>
      {children ? <div className="mt-2 text-xs text-slate-500">{children}</div> : null}
    </div>
  );
}

function DeliveredPerDayChart({ summary }: { summary: ImpactSummary }) {
  const days = summary.activityByDay;
  const maxDelivered = days.reduce((max, d) => Math.max(max, d.delivered), 0);

  return (
    <section
      aria-labelledby="delivered-per-day"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <h2 id="delivered-per-day" className="text-lg font-semibold text-slate-900">
        Delivered per day
      </h2>
      {days.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No deliveries yet</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <div className="flex h-48 min-w-full items-end gap-2">
            {days.map((d) => {
              const heightPct =
                maxDelivered > 0 ? Math.max(4, (d.delivered / maxDelivered) * 100) : 4;
              return (
                <div
                  key={d.day}
                  className="flex h-full min-w-12 flex-1 flex-col items-center justify-end gap-1"
                >
                  <span className="text-xs font-medium text-slate-700">
                    {formatCount(d.delivered)}
                  </span>
                  <div
                    className="w-full rounded-t bg-emerald-500"
                    style={{ height: `${heightPct}%` }}
                    role="img"
                    aria-label={`${d.day}: ${d.delivered} delivered`}
                  />
                  <span className="text-xs text-slate-500">{d.day}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function DeliveredByCategoryChart({ summary }: { summary: ImpactSummary }) {
  const categories = summary.deliveredByFoodType;
  const maxKg = categories.reduce((max, c) => Math.max(max, c.kg), 0);

  return (
    <section
      aria-labelledby="delivered-by-category"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <h2 id="delivered-by-category" className="text-lg font-semibold text-slate-900">
        Delivered food by category
      </h2>
      {categories.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No deliveries yet</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {categories.map((c) => {
            const widthPct = maxKg > 0 ? (c.kg / maxKg) * 100 : 0;
            return (
              <li key={c.foodType} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-slate-900">{c.foodType}</span>
                  <span className="text-slate-500">
                    {formatKg(c.kg)} from {formatCount(c.count)}{" "}
                    {c.count === 1 ? "delivery" : "deliveries"}
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-emerald-500"
                    style={{ width: `${widthPct}%` }}
                    role="img"
                    aria-label={`${c.foodType}: ${c.kg} kg`}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RecentDeliveriesTable({ rows }: { rows: RecentDonationInput[] }) {
  return (
    <section
      aria-labelledby="recent-deliveries"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <h2 id="recent-deliveries" className="text-lg font-semibold text-slate-900">
        Recent successful donations
      </h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No delivered donations yet</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th scope="col" className="py-2 pr-4 font-medium">Food</th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">Quantity (kg)</th>
                <th scope="col" className="py-2 pr-4 font-medium">Caterer</th>
                <th scope="col" className="py-2 pr-4 font-medium">Receiver</th>
                <th scope="col" className="py-2 font-medium">Delivered at</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 text-slate-900">
                  <td className="py-2 pr-4">{r.foodType}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {r.quantityKg.toLocaleString("en-US", { maximumFractionDigits: 1 })}
                  </td>
                  <td className="py-2 pr-4">{r.catererName}</td>
                  <td className="py-2 pr-4">{r.receiverName ?? "Not recorded"}</td>
                  <td className="py-2">
                    <time dateTime={r.updatedAt.toISOString()}>
                      {r.updatedAt.toISOString()}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function ImpactContent() {
  await connection();

  const donationRows = await prisma.foodDonation.findMany({
    select: {
      id: true,
      status: true,
      quantityKg: true,
      foodType: true,
      updatedAt: true,
      createdAt: true,
      catererId: true,
      currentReceiverId: true,
      caterer: { select: { name: true } },
      currentReceiver: { select: { name: true } },
    },
  });
  const [catererCount, receiverCount] = await Promise.all([
    prisma.caterer.count(),
    prisma.receiver.count(),
  ]);

  const donations: ImpactDonationInput[] = donationRows.map((d) => ({
    status: d.status,
    quantityKg: d.quantityKg,
    foodType: d.foodType,
    updatedAt: d.updatedAt,
  }));

  const summary: ImpactSummary = computeImpact(donations, {
    caterers: catererCount,
    receivers: receiverCount,
  });

  const recentInputs: RecentDonationInput[] = donationRows.map((d) => ({
    id: d.id,
    status: d.status,
    quantityKg: d.quantityKg,
    foodType: d.foodType,
    updatedAt: d.updatedAt,
    createdAt: d.createdAt,
    catererName: d.caterer.name,
    receiverName: d.currentReceiver?.name ?? null,
  }));
  const recentRows = recentDelivered(recentInputs, RECENT_LIMIT);

  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Key figures" className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="Food rescued (kg)" value={formatKg(summary.deliveredKg)}>
            Delivered donations only
          </KpiCard>
          <KpiCard label="Estimated meals saved" value={formatCount(summary.estimatedMealsSaved)}>
            Meals are estimated at {IMPACT_ASSUMPTIONS.kgPerMeal} kg per meal. This is an assumed
            planning figure, not a certified measurement.
          </KpiCard>
          <KpiCard label="Successful deliveries" value={formatCount(summary.successfulDeliveries)}>
            Donations with status DELIVERED
          </KpiCard>
          <KpiCard label="Active donations" value={formatCount(summary.activeDonations)}>
            POSTED, OFFERED, CLAIMED and COLLECTED
          </KpiCard>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <KpiCard label="Registered caterers" value={formatCount(summary.caterers)} />
          <KpiCard label="Registered receivers" value={formatCount(summary.receivers)} />
        </div>
      </section>

      <section
        aria-labelledby="food-waste-avoided"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 id="food-waste-avoided" className="text-lg font-semibold text-slate-900">
          Food waste avoided
        </h2>
        <p className="mt-2 text-3xl font-semibold text-slate-900">{formatKg(summary.deliveredKg)}</p>
        <p className="mt-2 text-sm text-slate-500">
          Estimate: the weight of food delivered to receivers, as recorded in the platform. Counts
          only DELIVERED donations. It is not a measured waste or emissions figure.
        </p>
      </section>

      <section
        aria-labelledby="active-breakdown"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 id="active-breakdown" className="text-lg font-semibold text-slate-900">
          Active donations breakdown
        </h2>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {ACTIVE_STATUS_ORDER.map((status) => (
            <div key={status} className="flex flex-col gap-1">
              <dt className="text-sm font-medium text-slate-500">{status}</dt>
              <dd className="text-2xl font-semibold text-slate-900">
                {formatCount(summary.activeByStatus[status])}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <DeliveredPerDayChart summary={summary} />
        <DeliveredByCategoryChart summary={summary} />
      </div>

      <RecentDeliveriesTable rows={recentRows} />

      <p className="text-xs text-slate-500">
        Figures are computed live from the platform database on each page load.
      </p>
    </div>
  );
}

export default function ImpactPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold text-slate-900">RescueLoop impact</h1>
        <p className="text-sm text-slate-600">
          A live summary of food rescued through the platform, based on recorded donations.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-slate-500">Loading impact…</p>}>
        <ImpactContent />
      </Suspense>
    </main>
  );
}
