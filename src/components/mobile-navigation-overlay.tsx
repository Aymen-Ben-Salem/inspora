"use client";

import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { SITE_NAV_ITEMS } from "./site-navigation";
import { MobileNavigationActionContext } from "./mobile-navigation-actions";
import { mobileNavigationHeadingClass, mobileNavigationItemClass } from "./mobile-navigation-styles";
import { SponsorIcons } from "./sponsorship/sponsor-icons";

const browseItems = SITE_NAV_ITEMS.filter(
  (item) => item.kind === "link" && item.href !== "/info",
);
const infoItem = SITE_NAV_ITEMS.find(
  (item) => item.kind === "link" && item.href === "/info",
);

export function MobileNavigationOverlay({
  closing,
  onClose,
  onClosed,
  onContact,
  onAction,
  activeHref,
  auth,
  showMcp = false,
  showTools = false,
}: {
  closing: boolean;
  onClose: () => void;
  onClosed: () => void;
  onContact: () => void;
  onAction: (action: () => void) => void;
  activeHref: "/" | "/websites" | "/logos" | "/saved" | "/info" | "/sponsor" | "/mcp" | "/tools";
  auth: ReactNode;
  showMcp?: boolean;
  showTools?: boolean;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Site navigation"
      data-state={closing ? "closing" : "open"}
      onAnimationEnd={(event) => {
        if (closing && event.target === event.currentTarget) onClosed();
      }}
      style={{ inset: 0, width: "100dvw" }}
      className="mobile-nav-overlay fixed z-[90] overflow-y-auto bg-white lg:hidden"
    >
      <nav
        aria-label="Mobile navigation"
        className="mobile-nav-directory relative min-h-[100dvh] px-4 pb-[max(28px,env(safe-area-inset-bottom))] pt-[max(16px,env(safe-area-inset-top))] sm:px-5"
      >
        <button
          type="button"
          autoFocus
          aria-label="Close navigation"
          onClick={onClose}
          className="focus-ring absolute right-4 top-[max(16px,env(safe-area-inset-top))] flex size-10 items-center justify-center border border-black/15 text-[#262626] transition-colors hover:border-black/25 hover:text-[#777] sm:right-5"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-[19px]"
            fill="none"
          >
            <path
              d="m6 6 12 12M18 6 6 18"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <section aria-labelledby="mobile-nav-browse" className="pt-14">
          <h2
            id="mobile-nav-browse"
            className={mobileNavigationHeadingClass}
          >
            Browse
          </h2>

          <div className="mt-2 flex flex-col items-start">
            {[...browseItems.filter(item => item.href !== "/saved"), ...(showMcp ? [{ label: "MCP", href: "/mcp" as const }] : []), ...(showTools ? [{ label: "Tools", href: "/tools" as const }] : [])].map((item) => (
              <Link
                key={item.label}
                href={item.href as Route}
                prefetch={true}
                aria-current={item.href === activeHref ? "page" : undefined}
                onClick={onClose}
                className={`focus-ring ${mobileNavigationItemClass} transition-colors ${
                  item.href === activeHref
                    ? "text-[#262626]"
                    : "text-[#777] hover:text-[#262626]"
                }`}
              >
                {item.label}
                {item.href === "/mcp" || item.href === "/tools" ? <span className="ml-2 rounded-[3px] bg-[#767676] px-1 py-0.5 align-middle text-[10px] leading-none text-white">New</span> : null}
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="mobile-nav-inspora" className="mt-6">
          <h2
            id="mobile-nav-inspora"
            className={mobileNavigationHeadingClass}
          >
            Inspora
          </h2>
          <div className="mt-2 flex flex-col items-start">
            {infoItem ? (
              <Link
                href={infoItem.href as Route}
                aria-current={activeHref === "/info" ? "page" : undefined}
                onClick={onClose}
                className={`focus-ring transition-colors hover:text-[#262626] ${
                  activeHref === "/info" ? "text-[#262626]" : "text-[#777]"
                }`}
              >
                <span className={mobileNavigationItemClass}>
                  {infoItem.label}
                </span>
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => {
                onClose();
                onContact();
              }}
              className="focus-ring appearance-none border-0 bg-transparent p-0 text-left text-[#777] transition-colors hover:text-[#262626]"
            >
              <span className={mobileNavigationItemClass}>Contact</span>
            </button>
          </div>
        </section>

        <MobileNavigationActionContext.Provider value={onAction}>
          {auth}
        </MobileNavigationActionContext.Provider>
        <section aria-labelledby="mobile-nav-sponsors" className="mt-6">
          <h2 id="mobile-nav-sponsors" className={mobileNavigationHeadingClass}>Sponsorship</h2>
          <div className="mt-2 flex flex-col items-start">
            <SponsorIcons />
            <Link
              href={"/sponsor" as Route}
              onClick={onClose}
              aria-current={activeHref === "/sponsor" ? "page" : undefined}
              className={`focus-ring ${mobileNavigationItemClass} transition-colors ${activeHref === "/sponsor" ? "text-[#262626]" : "text-[#777] hover:text-[#262626]"}`}
            >
              Become a sponsor +
            </Link>
          </div>
        </section>
      </nav>
    </div>
  );
}
