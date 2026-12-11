import Link from "next/link";

import { CrumbsWordmark } from "@/components/crumbs-brand";

const footerLinkClass =
  "text-[15px] font-medium text-[var(--ink-soft)] transition-colors hover:text-[var(--ink)]";

export function SiteFooter() {
  return (
    <footer className="mt-12 border-t-2 border-[var(--line)] bg-[var(--paper)]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-10 sm:px-8 sm:py-12">
        <div className="flex flex-col justify-between gap-10 md:flex-row md:items-start">
          <div className="max-w-sm">
            <Link aria-label="Crumbs home" className="inline-flex" href="/">
              <CrumbsWordmark className="text-[1.75rem]" />
            </Link>
            <figure className="mt-4">
              <blockquote className="text-[15px] font-medium leading-relaxed text-[var(--ink-soft)]">
                &ldquo;Wherever you go becomes a part of you somehow.&rdquo;
              </blockquote>
              <figcaption className="mt-1.5 text-sm font-semibold text-[var(--ink)]">
                Anita Desai
              </figcaption>
            </figure>
          </div>

          <div className="grid grid-cols-2 gap-10 sm:grid-cols-3 sm:gap-12">
            <div>
              <p className="text-sm font-bold text-[var(--ink)]">Product</p>
              <ul className="mt-3 flex flex-col gap-2">
                <li>
                  <Link className={footerLinkClass} href="/">
                    Follow a trip
                  </Link>
                </li>
                <li>
                  <Link className={footerLinkClass} href="/auth">
                    Sign in
                  </Link>
                </li>
                <li>
                  <Link className={footerLinkClass} href="/trips/new">
                    Start a trip
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="text-sm font-bold text-[var(--ink)]">Company</p>
              <ul className="mt-3 flex flex-col gap-2">
                <li>
                  <a className={footerLinkClass} href="#about">
                    About
                  </a>
                </li>
                <li>
                  <a className={footerLinkClass} href="#help">
                    Help
                  </a>
                </li>
                <li>
                  <a
                    className={footerLinkClass}
                    href="mailto:hello@followmycrumbs.com"
                  >
                    Contact
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="text-sm font-bold text-[var(--ink)]">Legal</p>
              <ul className="mt-3 flex flex-col gap-2">
                <li>
                  <a className={footerLinkClass} href="#privacy">
                    Privacy
                  </a>
                </li>
                <li>
                  <a className={footerLinkClass} href="#terms">
                    Terms
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-2 border-t-2 border-[var(--line)] pt-6 text-sm font-medium text-[var(--ink-soft)] sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} Crumbs</p>
          <p>Private map-first travel journals.</p>
        </div>
      </div>
    </footer>
  );
}
