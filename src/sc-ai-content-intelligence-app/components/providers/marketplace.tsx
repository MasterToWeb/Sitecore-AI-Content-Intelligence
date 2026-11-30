"use client";

import {
  type ApplicationContext,
  ClientSDK,
} from "@sitecore-marketplace-sdk/client";
import { XMC } from "@sitecore-marketplace-sdk/xmc";
import type React from "react";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

interface ClientSDKProviderProps {
  children: ReactNode;
}

const CONNECT_TIMEOUT_MS = 15_000;

const ClientSDKContext = createContext<ClientSDK | null>(null);
const AppContextContext = createContext<ApplicationContext | null>(null);

export const MarketplaceProvider: React.FC<ClientSDKProviderProps> = ({
  children,
}) => {
  const [client, setClient] = useState<ClientSDK | null>(null);
  const [appContext, setAppContext] = useState<ApplicationContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const fail = (message: string, err?: unknown) => {
      if (err) console.error(`[marketplace] ${message}`, err);
      if (active) setError(message);
    };

    // If the host never answers (e.g. the app was opened outside Sitecore),
    // show an error instead of an endless spinner.
    const timeout = setTimeout(
      () => fail("Timed out waiting for Sitecore. Open this app from Sitecore Pages."),
      CONNECT_TIMEOUT_MS,
    );

    (async () => {
      try {
        if (window.parent === window) {
          throw new Error("This app must be opened inside Sitecore.");
        }
        const sdk = await ClientSDK.init({ target: window.parent, modules: [XMC] });
        if (!active) return;
        const res = await sdk.query("application.context");
        if (!active) return;
        if (!res?.data) throw new Error("Sitecore did not return an application context.");
        clearTimeout(timeout);
        setError(null); // a slow host may answer after the timeout fired
        setClient(sdk);
        setAppContext(res.data);
      } catch (err) {
        clearTimeout(timeout);
        fail(err instanceof Error ? err.message : "Could not connect to Sitecore.", err);
      }
    })();

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [attempt]);

  if (error) {
    return (
      <div role="alert" className="mx-auto max-w-md p-6 text-sm">
        <h1 className="mb-2 font-semibold">Unable to connect to Sitecore</h1>
        <p className="mb-2 text-muted-foreground">{error}</p>
        <p className="mb-4 text-xs text-muted-foreground">
          Check that the app is opened from Sitecore Pages and that its extension point is
          configured in the Cloud Portal.
        </p>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
          onClick={() => {
            setError(null);
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (!client || !appContext) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground"
      >
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        Connecting to Sitecore…
      </div>
    );
  }

  return (
    <ClientSDKContext.Provider value={client}>
      <AppContextContext.Provider value={appContext}>
        {children}
      </AppContextContext.Provider>
    </ClientSDKContext.Provider>
  );
};

export const useMarketplaceClient = () => {
  const context = useContext(ClientSDKContext);
  if (!context) {
    throw new Error(
      "useMarketplaceClient must be used within a ClientSDKProvider",
    );
  }
  return context;
};

export const useAppContext = () => {
  const context = useContext(AppContextContext);
  if (!context) {
    throw new Error("useAppContext must be used within a ClientSDKProvider");
  }
  return context;
};
