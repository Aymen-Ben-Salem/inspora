"use client";

import { useAuth } from "@clerk/nextjs";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { type ReactNode, createContext, useCallback, useContext, useMemo } from "react";
import { rememberPublicAuthReturn } from "@/auth/public-auth-return";

// Who is using the tools, as the browser knows: the pages render the same for everyone (they never read the
// session), and the account shows up here once Clerk has loaded. Saving designs and short links need it; the
// server actions check the session again for themselves (access.ts).

export type ToolsAccount = {
  /** The signed-in account, or null (signed out, or not known yet). */
  userId: string | null;
  /** Whether the browser knows yet. */
  loaded: boolean;
  /** Opens sign-in over the page and comes back here; null where this site has no sign-in. */
  signIn: (() => void) | null;
};

const NO_ACCOUNTS: ToolsAccount = { userId: null, loaded: true, signIn: null };
const AccountContext = createContext<ToolsAccount>(NO_ACCOUNTS);

/** `clerk`: whether this site has sign-in (the page asks the server); only then is Clerk asked anything. */
export function ToolsAccountProvider({ clerk, children }: { clerk: boolean; children: ReactNode }) {
  return clerk ? <ClerkAccount>{children}</ClerkAccount> : <AccountContext.Provider value={NO_ACCOUNTS}>{children}</AccountContext.Provider>;
}

function ClerkAccount({ children }: { children: ReactNode }) {
  const { isLoaded, userId } = useAuth();
  const router = useRouter();
  const signIn = useCallback(() => {
    rememberPublicAuthReturn();
    const here = `${window.location.pathname}${window.location.search}`;
    router.push(`/sign-in?redirect_url=${encodeURIComponent(here)}` as Route, { scroll: false });
  }, [router]);
  const value = useMemo<ToolsAccount>(() => ({ userId: isLoaded ? (userId ?? null) : null, loaded: isLoaded, signIn }), [isLoaded, userId, signIn]);
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export const useToolsAccount = () => useContext(AccountContext);
