import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { computeImpact, type ImpactDonationInput } from "@/lib/impact";

const STEPS = [
  {
    title: "Caterers post surplus",
    text: "Share the food type, quantity and pickup window in under a minute.",
    badge: "badge-orange",
  },
  {
    title: "Best-placed receiver is matched",
    text: "A transparent score ranks eligible NGOs and community kitchens for every donation.",
    badge: "badge-lime",
  },
  {
    title: "Food reaches people",
    text: "Receivers accept, confirm collection and delivery, and the impact dashboard updates.",
    badge: "badge-emerald",
  },
];

function HeroIllustration() {
  return (
    <svg
      viewBox="0 0 480 400"
      role="img"
      aria-label="Illustration of surplus food travelling from a caterer to a community kitchen"
      className="rl-float mx-auto w-full max-w-md"
    >
      <defs>
        <linearGradient id="hero-bg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#d9f99d" />
          <stop offset="1" stopColor="#fed7aa" />
        </linearGradient>
      </defs>
      <circle cx="240" cy="200" r="184" fill="url(#hero-bg)" opacity="0.7" />
      <path d="M92 290 Q240 60 388 290" fill="none" stroke="#0b1f3a" strokeWidth="3" strokeDasharray="8 10" />
      <circle cx="92" cy="290" r="20" fill="#059669" />
      <circle cx="92" cy="290" r="7" fill="#ffffff" />
      <circle cx="388" cy="290" r="20" fill="#f97316" />
      <circle cx="388" cy="290" r="7" fill="#ffffff" />
      <path d="M160 250 H320 Q312 335 240 340 Q168 335 160 250 Z" fill="#ffffff" stroke="#0b1f3a" strokeWidth="4" />
      <path d="M176 250 Q240 178 304 250 Z" fill="#f97316" />
      <path d="M240 184 Q222 146 246 120 Q264 152 240 184 Z" fill="#84cc16" />
      <path d="M214 196 Q190 176 200 150 Q226 166 214 196 Z" fill="#65a30d" />
      <rect x="296" y="60" width="140" height="56" rx="16" fill="#ffffff" stroke="#0b1f3a" strokeOpacity="0.1" />
      <circle cx="320" cy="88" r="11" fill="#059669" />
      <path d="M315 88 L319 92 L326 84" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <text x="340" y="93" fontSize="16" fontWeight="700" fill="#0b1f3a">Matched</text>
    </svg>
  );
}

function StatCard({ label, value, unit, tone }: { label: string; value: string; unit: string; tone: string }) {
  return (
    <div className={`card p-6 ${tone}`}>
      <p className="text-sm font-semibold uppercase tracking-wide text-navy-700">{label}</p>
      <p className="mt-3 text-4xl font-extrabold text-navy-900">{value}</p>
      <p className="mt-1 text-sm text-slate-600">{unit}</p>
    </div>
  );
}

async function ImpactStats() {
	await connection();
  const donationRows = await prisma.foodDonation.findMany({
    select: { status: true, quantityKg: true, foodType: true, updatedAt: true },
  });
  const [caterers, receivers] = await Promise.all([prisma.caterer.count(), prisma.receiver.count()]);
  const donations: ImpactDonationInput[] = donationRows.map((d) => ({
    status: d.status,
    quantityKg: d.quantityKg,
    foodType: d.foodType,
    updatedAt: d.updatedAt,
  }));
  const summary = computeImpact(donations, { caterers, receivers });

  return (
    <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard label="Food rescued" value={summary.deliveredKg.toLocaleString("en-US")} unit="kg delivered" tone="border-t-4 border-t-emerald-600" />
      <StatCard label="Meals saved" value={summary.estimatedMealsSaved.toLocaleString("en-US")} unit="estimated meals" tone="border-t-4 border-t-lime-500" />
      <StatCard label="Successful deliveries" value={summary.successfulDeliveries.toLocaleString("en-US")} unit="completed handovers" tone="border-t-4 border-t-orange-500" />
      <StatCard label="Partners" value={(summary.caterers + summary.receivers).toLocaleString("en-US")} unit={`${summary.caterers} caterers and ${summary.receivers} receivers`} tone="border-t-4 border-t-coral-500" />
    </div>
  );
}

function ImpactStatsFallback() {
  return <p className="mt-8 text-sm text-slate-600">Impact figures are loading.</p>;
}

export default function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-16 md:grid-cols-2 md:py-24">
        <div className="rl-rise flex flex-col gap-6">
          <span className="badge w-fit bg-lime-200 text-emerald-900">Food surplus rescue platform</span>
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-navy-900 sm:text-5xl">
            Rescue Food. Restore Hope.
          </h1>
          <p className="max-w-xl text-lg leading-8 text-slate-600">
            Caterers post surplus food. RescueLoop matches each donation to the best-placed NGO or community kitchen, which accepts it, collects it and delivers it to people who need it.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href="/login" className="btn-primary">Sign in to the demo</Link>
            <Link href="/impact" className="btn-secondary">View impact dashboard</Link>
          </div>
        </div>
        <HeroIllustration />
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 pb-16">
        <h2 className="text-2xl font-bold text-navy-900">How it works</h2>
        <ol className="mt-6 grid gap-6 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="card p-6">
              <span className={`badge ${step.badge}`}>Step {index + 1}</span>
              <h3 className="mt-4 text-lg font-semibold text-navy-900">{step.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-16 md:grid-cols-2">
        <Link href="/login" className="card group flex flex-col gap-3 p-8">
          <span className="text-sm font-semibold uppercase tracking-wide text-orange-600">For caterers</span>
          <h3 className="text-2xl font-bold text-navy-900">Post a surplus donation</h3>
          <p className="text-slate-600">Sign in as a demo caterer, share the food you have, and watch it get matched.</p>
          <span className="mt-2 font-semibold text-emerald-700 group-hover:underline">Choose a caterer persona</span>
        </Link>
        <Link href="/login" className="card group flex flex-col gap-3 p-8">
          <span className="text-sm font-semibold uppercase tracking-wide text-emerald-700">For NGOs and kitchens</span>
          <h3 className="text-2xl font-bold text-navy-900">Accept and deliver food</h3>
          <p className="text-slate-600">Sign in as a demo receiver to review offers, confirm collection and record delivery.</p>
          <span className="mt-2 font-semibold text-emerald-700 group-hover:underline">Choose a receiver persona</span>
        </Link>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 pb-24">
        <h2 className="text-2xl font-bold text-navy-900">Impact so far</h2>
        <p className="mt-2 text-sm text-slate-600">Live figures from the demo database. Meals are estimates.</p>
        <Suspense fallback={<ImpactStatsFallback />}>
          <ImpactStats />
        </Suspense>
      </section>
    </main>
  );
}
