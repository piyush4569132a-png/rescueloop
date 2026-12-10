import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { prisma } from "@/lib/db";

function kindLabel(kind: string): string {
  return kind === "NGO" ? "NGO" : "Community kitchen";
}

export default function ReceiverIndexPage() {
  return (
    <Suspense fallback={<p>Loading receivers…</p>}>
      <ReceiverList />
    </Suspense>
  );
}

async function ReceiverList() {
  await connection();
  const receivers = await prisma.receiver.findMany({
    select: { id: true, name: true, kind: true, areaName: true, isActive: true },
    orderBy: { name: "asc" },
  });

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">RescueLoop</p>
          <h1 className="text-2xl font-semibold text-slate-900">Receiver dashboard</h1>
          <p className="mt-2 text-sm text-slate-700">
            Choose your organisation to view its offers and collections.
          </p>
        </header>

        {receivers.length === 0 ? (
          <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm text-slate-700">
              No receivers registered yet. Run the demo seed (npm run db:seed) to add synthetic data.
            </p>
          </section>
        ) : (
          <ul className="flex flex-col gap-3">
            {receivers.map((receiver) => (
              <li key={receiver.id}>
                <Link
                  href={`/receiver/${receiver.id}`}
                  className="flex flex-col gap-1 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:ring-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-slate-900">{receiver.name}</span>
                    {receiver.isActive ? null : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
                        Inactive
                      </span>
                    )}
                  </span>
                  <span className="text-sm text-slate-600">
                    {kindLabel(receiver.kind)} · {receiver.areaName}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
