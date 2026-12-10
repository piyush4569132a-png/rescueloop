import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { runExpirySweep } from "@/lib/expiry";
import { postDonationAction } from "./actions";

const FOOD_TYPES = [
  "cooked meals",
  "rice and dal",
  "bread and bakery",
  "fruit and vegetables",
  "packaged snacks",
] as const;

const STORAGE_OPTIONS = ["AMBIENT", "CHILLED", "FROZEN"] as const;

function formatDateTime(date: Date): string {
  return `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export default function CatererPage({
  searchParams,
}: {
  searchParams: Promise<{ posted?: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <CatererForm searchParams={searchParams} />
    </Suspense>
  );
}

async function CatererForm({
  searchParams,
}: {
  searchParams: Promise<{ posted?: string }>;
}) {
  const session = await getSession();
  if (!session || session.role !== "CATERER") {
    redirect("/login");
  }

  await runExpirySweep();

  const [caterers, params] = await Promise.all([
    prisma.caterer.findMany({
      select: { id: true, name: true, areaName: true },
      orderBy: { name: "asc" },
    }),
    searchParams,
  ]);

  const postedId = params.posted;
  const posted = postedId
    ? await prisma.foodDonation.findUnique({
        where: { id: postedId, catererId: session.recordId },
        select: {
          id: true,
          status: true,
          currentReceiverId: true,
          foodType: true,
          quantityKg: true,
          claimDeadlineAt: true,
        },
      })
    : null;

  const offeredReceiver =
    posted && posted.currentReceiverId
      ? await prisma.receiver.findUnique({
          where: { id: posted.currentReceiverId },
          select: { name: true },
        })
      : null;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">Rescue Surplus</p>
          <h1 className="text-2xl font-semibold text-slate-900">Post a donation</h1>
        </header>

        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          This platform connects donors and receivers; it does not certify food safety.
          Check storage and time limits before collecting.
        </p>

        {postedId ? (
          <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            {posted ? (
              <>
                <h2 className="text-lg font-semibold text-slate-900">Donation posted</h2>
                <dl className="mt-4 flex flex-col gap-3">
                  <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                    <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">Food type</dt>
                    <dd className="text-sm text-slate-900">{posted.foodType}</dd>
                  </div>
                  <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                    <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">Quantity</dt>
                    <dd className="text-sm text-slate-900">{posted.quantityKg} kg</dd>
                  </div>
                  <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                    <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">Status</dt>
                    <dd className="text-sm text-slate-900">{posted.status}</dd>
                  </div>
                  <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                    <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">Offered to</dt>
                    <dd className="text-sm text-slate-900">
                      {posted.status === "UNPLACED"
                        ? "No eligible receiver found yet"
                        : offeredReceiver
                          ? offeredReceiver.name
                          : "No receiver assigned yet"}
                    </dd>
                  </div>
                  {posted.claimDeadlineAt ? (
                    <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                      <dt className="w-40 shrink-0 text-sm font-medium text-slate-500">Claim deadline</dt>
                      <dd className="text-sm text-slate-900">
                        {formatDateTime(posted.claimDeadlineAt)}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                <p className="mt-4 text-sm">
                  <Link href={`/caterer/${posted.id}`} className="font-medium text-emerald-700 hover:underline">
                    View donation status
                  </Link>
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-700">Donation not found.</p>
            )}
          </section>
        ) : null}

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          {caterers.length === 0 ? (
            <p className="text-sm text-slate-700">No caterers. Run the seed first.</p>
          ) : (
            <form action={postDonationAction} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="catererId" className="text-sm font-medium text-slate-700">
                  Caterer
                </label>
                <select
                  id="catererId"
                  name="catererId"
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {caterers.map((caterer) => (
                    <option key={caterer.id} value={caterer.id}>
                      {caterer.name} ({caterer.areaName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="foodType" className="text-sm font-medium text-slate-700">
                  Food type
                </label>
                <select
                  id="foodType"
                  name="foodType"
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {FOOD_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="quantityKg" className="text-sm font-medium text-slate-700">
                  Quantity (kg)
                </label>
                <input
                  id="quantityKg"
                  name="quantityKg"
                  type="number"
                  step={0.5}
                  min={0.5}
                  defaultValue={20}
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="minutesUntilPickup" className="text-sm font-medium text-slate-700">
                  Minutes until pickup
                </label>
                <input
                  id="minutesUntilPickup"
                  name="minutesUntilPickup"
                  type="number"
                  step={1}
                  min={15}
                  defaultValue={120}
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="storageRequirement" className="text-sm font-medium text-slate-700">
                  Storage requirement
                </label>
                <select
                  id="storageRequirement"
                  name="storageRequirement"
                  defaultValue="CHILLED"
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {STORAGE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="allergens" className="text-sm font-medium text-slate-700">
                  Allergens (optional)
                </label>
                <input
                  id="allergens"
                  name="allergens"
                  type="text"
                  placeholder="e.g. nuts, dairy"
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="claimWindowMinutes" className="text-sm font-medium text-slate-700">
                  Claim window (minutes)
                </label>
                <input
                  id="claimWindowMinutes"
                  name="claimWindowMinutes"
                  type="number"
                  step={1}
                  min={5}
                  defaultValue={30}
                  required
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="description" className="text-sm font-medium text-slate-700">
                  Description (optional)
                </label>
                <input
                  id="description"
                  name="description"
                  type="text"
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <button
                  type="submit"
                  className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Post donation
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
