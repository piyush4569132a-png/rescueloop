import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { loginAction, logoutAction } from "./actions";

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ signedOut?: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading personas…</p>}>
      <LoginPersonas searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginPersonas({
  searchParams,
}: {
  searchParams: Promise<{ signedOut?: string }>;
}) {
  const { signedOut } = await searchParams;
  const showSignedOut = signedOut === "1";
  const session = await getSession();
  const [caterers, receivers] = await Promise.all([
    prisma.caterer.findMany({
      select: { id: true, name: true, areaName: true },
      orderBy: { name: "asc" },
    }),
    prisma.receiver.findMany({
      select: { id: true, name: true, areaName: true, kind: true, isActive: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const buttonClass =
    "w-full rounded-md border border-slate-300 bg-white px-4 py-2 text-left text-sm text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        {showSignedOut ? (
          <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
            You have signed out.
          </p>
        ) : null}

        <header>
          <p className="text-sm font-medium text-emerald-700">Rescue Surplus</p>
          <h1 className="text-2xl font-semibold text-slate-900">Sign in to the demo</h1>
        </header>

        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          Choose a demo persona. No password is needed. Only synthetic data is used. Your
          session lasts four hours.
        </p>

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">Caterers</h2>
          {caterers.length === 0 ? (
            <p className="mt-3 text-sm text-slate-700">
              No demo personas yet. Run npm run db:seed locally.
            </p>
          ) : (
            <form action={loginAction} className="mt-4 flex flex-col gap-2">
              {caterers.map((caterer) => (
                <button key={caterer.id} type="submit" name="persona" value={`CATERER:${caterer.id}`} className={buttonClass}>
                  {caterer.name} ({caterer.areaName})
                </button>
              ))}
            </form>
          )}
        </section>

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">Receivers</h2>
          {receivers.length === 0 ? (
            <p className="mt-3 text-sm text-slate-700">
              No demo personas yet. Run npm run db:seed locally.
            </p>
          ) : (
            <form action={loginAction} className="mt-4 flex flex-col gap-2">
              {receivers.map((receiver) => (
                <button
                  key={receiver.id}
                  type="submit"
                  name="persona"
                  value={`RECEIVER:${receiver.id}`}
                  disabled={!receiver.isActive}
                  className={buttonClass}
                >
                  {receiver.name} ({receiver.areaName})
                  {receiver.isActive ? "" : " (inactive)"}
                </button>
              ))}
            </form>
          )}
        </section>

        <section className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">How to test</h2>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>Sign in as a caterer and post a donation.</li>
            <li>Sign in as the matching receiver and accept it.</li>
            <li>Confirm collection, then delivery.</li>
            <li>View the impact dashboard, which stays public.</li>
          </ol>
        </section>

        {session ? (
          <form action={logoutAction}>
            <button
              type="submit"
              className="rounded-md bg-slate-200 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-300"
            >
              Sign out
            </button>
          </form>
        ) : null}
      </div>
    </main>
  );
}
