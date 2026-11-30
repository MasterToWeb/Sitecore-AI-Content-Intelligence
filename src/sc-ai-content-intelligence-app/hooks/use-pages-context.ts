"use client";

import { useMarketplaceClient } from "@/components/providers/marketplace";
import type { PagesContext } from "@sitecore-marketplace-sdk/client";
import { useEffect, useRef, useState } from "react";

export type PagesCtx = PagesContext;


/**
 * Subscribes to the Pages editor context (current page/site) and keeps it updated
 * as the editor navigates. `onPageChange` fires whenever the context changes.
 */
export function usePagesContext(onPageChange?: () => void) {
  const client = useMarketplaceClient();
  const [sdkReady, setSdkReady] = useState(false);
  const [pagesContext, setPagesContext] = useState<PagesCtx | null>(null);
  const unsubRef = useRef<(() => void) | undefined>(undefined);
  const onPageChangeRef = useRef(onPageChange);
  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  useEffect(() => {
    let active = true;

    // Safety net: if the SDK query never resolves/rejects (e.g. outside Sitecore),
    // unblock the UI after 6 seconds so the panel doesn't show a spinner forever.
    const sdkTimeout = setTimeout(() => {
      if (active) setSdkReady(true);
    }, 6_000);

    client
      .query("pages.context", {
        subscribe: true,
        onSuccess: (data) => {
          if (!active) return;
          setPagesContext(data);
          onPageChangeRef.current?.();
        },
      })
      .then((result) => {
        clearTimeout(sdkTimeout);
        if (!active) return;
        if (result.data) setPagesContext(result.data);
        unsubRef.current = result.unsubscribe;
        setSdkReady(true);
      })
      .catch(() => {
        clearTimeout(sdkTimeout);
        if (active) setSdkReady(true);
      });

    return () => {
      active = false;
      clearTimeout(sdkTimeout);
      unsubRef.current?.();
    };
  }, [client]);

  return { sdkReady, pagesContext };
}
