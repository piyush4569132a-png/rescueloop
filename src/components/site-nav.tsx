import Link from "next/link";
import { getSession } from "@/lib/auth";
import { logoutAction } from "@/app/login/actions";

const NAV_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "Home" },
  { href: "/caterer", label: "Caterer dashboard" },
  { href: "/impact", label: "Impact dashboard" },
  { href: "/receiver", label: "Receiver dashboard" },
];

const LINK_CLASS =
  "rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus-visible:bg-slate-100 focus-visible:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

export async function SiteNav(): Promise<React.JSX.Element> {
  const session = await getSession();
  return (
    <header className="w-full border-b border-slate-200 bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <Link
          href="/"
          className="rounded-md text-base font-semibold text-emerald-700 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        >
          RescueLoop
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          {NAV_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={LINK_CLASS}>
              {link.label}
            </Link>
          ))}
          {session ? (
            <form action={logoutAction}>
              <button type="submit" className={LINK_CLASS}>
                Sign out
              </button>
            </form>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
