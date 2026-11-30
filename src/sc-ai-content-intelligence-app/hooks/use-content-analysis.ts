"use client";

import { useAppContext, useMarketplaceClient } from "@/components/providers/marketplace";
import { fetchAIFindings } from "@/lib/content-intelligence/ai-client";
import {
  computeAnalysis,
  enrichFindingsWithFieldIds,
  formatItemId,
  runRulesEngine,
} from "@/lib/content-intelligence/analyzer";
import { fetchFieldState, fetchPageFields } from "@/lib/content-intelligence/page-fields";
import {
  DEFAULT_SETTINGS,
  fetchServerAIConfig,
  fetchSettings,
  fetchVendorConfig,
  type VendorConfig,
} from "@/lib/content-intelligence/settings";
import type {
  AIRunInfo,
  ContentAnalysis,
  ContentIntelligenceSettings,
  FieldData,
  Finding,
  SitecorePageData,
} from "@/lib/content-intelligence/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePagesContext } from "./use-pages-context";

/**
 * Owns the analysis pipeline for the current page: loads module settings, runs the
 * rules engine + AI analysis, and applies fixes back to Sitecore.
 */
export function useContentAnalysis() {
  const client = useMarketplaceClient();
  const appContext = useAppContext();

  const [analysis, setAnalysis] = useState<ContentAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [applyingFixId, setApplyingFixId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  const [analyzeStep, setAnalyzeStep] = useState("");
  const [settings, setSettings] = useState<ContentIntelligenceSettings>(DEFAULT_SETTINGS);
  const [vendorConfig, setVendorConfig] = useState<VendorConfig | null>(null);

  const resetForNewPage = useCallback(() => {
    // Clear stale results when the editor navigates to another page
    setAnalysis(null);
    setError(null);
    setAiWarning(null);
  }, []);
  const { sdkReady, pagesContext } = usePagesContext(resetForNewPage);

  /** Fields fetched by the last analysis — used by Apply Fix for pre-save checks. */
  const fieldsRef = useRef<FieldData[]>([]);

  const contextId =
    (appContext?.resourceAccess?.[0] as { context?: { preview?: string } } | undefined)?.context
      ?.preview ?? "";

  // Load settings from Sitecore once the SDK is ready
  useEffect(() => {
    if (!sdkReady || !contextId) return;
    let active = true;
    (async () => {
      const [s, serverConfig] = await Promise.all([
        fetchSettings(client, contextId),
        fetchServerAIConfig(),
      ]);
      if (!active) return;
      setSettings(s);
      const v = await fetchVendorConfig(client, contextId, s.aiVendor, serverConfig);
      if (active) setVendorConfig(v);
    })().catch((err) => {
      console.warn("[content-intelligence] failed to load settings:", err);
      if (active) {
        setError(
          `Could not load module settings from Sitecore (using defaults): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
    return () => {
      active = false;
    };
  }, [sdkReady, contextId, client]);

  const handleSettingsSaved = useCallback(
    (newSettings: ContentIntelligenceSettings, newVendorConfig: VendorConfig | null) => {
      setSettings(newSettings);
      setVendorConfig(newVendorConfig);
    },
    [],
  );

  const runAnalysis = useCallback(async () => {
    const pageInfo = pagesContext?.pageInfo as Record<string, unknown> | undefined;
    if (!pageInfo?.id) {
      setError("No page context available. Open a page in Sitecore Pages first.");
      return;
    }

    setAnalyzing(true);
    setError(null);
    setAiWarning(null);
    setAnalysis(null);

    try {
      const lang = (pageInfo.language as string | undefined) ?? "en";

      // 1. Fetch live field values for the page + the datasources its renderings use
      setAnalyzeStep("Fetching live field values…");
      const { fields } = await fetchPageFields(client, contextId, {
        itemId: pageInfo.id as string,
        path: (pageInfo.path as string) ?? "",
        language: lang,
        presentationDetails: (pageInfo.presentationDetails as string) || undefined,
      });
      fieldsRef.current = fields;

      // 2. Build structured page data
      const siteInfo = pagesContext?.siteInfo as Record<string, unknown> | undefined;
      const template = pageInfo.template as { name?: string; id?: string } | undefined;
      const pageData: SitecorePageData = {
        pageId: pageInfo.id as string,
        pageName: (pageInfo.name as string) ?? "",
        displayName: (pageInfo.displayName as string) ?? "",
        pagePath: (pageInfo.path as string) ?? "",
        pageRoute: (pageInfo.route as string) ?? "",
        language: lang,
        version: (pageInfo.version as number) ?? 1,
        revision: (pageInfo.revision as string) ?? "",
        templateName: template?.name ?? "",
        templateId: template?.id ?? "",
        siteName: (siteInfo?.name as string) ?? "",
        fields,
        layoutJson: (pageInfo.presentationDetails as string) ?? undefined,
      };

      // 3. Deterministic rules engine
      setAnalyzeStep("Running rules engine…");
      const ruleFindings = runRulesEngine(pageData, settings);

      // 4. AI semantic analysis (skipped when disabled in settings)
      let rawAiFindings: Finding[] = [];
      let aiRun: AIRunInfo | undefined;
      if (settings.enableAIAnalysis) {
        setAnalyzeStep("Running AI analysis…");
        const ai = await fetchAIFindings(pageData, settings, vendorConfig);
        rawAiFindings = ai.findings;
        aiRun = ai.ai;
        if (ai.error) setAiWarning(ai.error);
      }
      const aiFindings = enrichFindingsWithFieldIds(rawAiFindings, fields);

      // 5. Deduplicate: drop AI findings that repeat a rule finding for the same
      //    field AND category (a rule about length shouldn't hide an AI tone finding)
      const ruleKeys = new Set(
        ruleFindings
          .filter((f) => f.fieldName)
          .map((f) => `${f.fieldName!.toLowerCase()}|${f.category}`),
      );
      const uniqueAiFindings = aiFindings.filter(
        (f) => !f.fieldName || !ruleKeys.has(`${f.fieldName.toLowerCase()}|${f.category}`),
      );

      // 6. Compute final score
      setAnalyzeStep("Computing scores…");
      const result = computeAnalysis(pageData, [...ruleFindings, ...uniqueAiFindings], settings);
      setAnalysis({ ...result, ai: aiRun });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed. Please retry.");
    } finally {
      setAnalyzing(false);
      setAnalyzeStep("");
    }
  }, [client, pagesContext, contextId, settings, vendorConfig]);

  /**
   * Writes `next` to the finding's field, after re-reading the field to confirm it still
   * holds `expected`. Also refreshes the revision: the cached Pages revision goes stale
   * after the first save, and the editor may have changed the field since the analysis.
   */
  const writeField = useCallback(
    async (finding: Finding, expected: string, next: string, conflictMessage: string) => {
      const pageInfo = pagesContext?.pageInfo as Record<string, unknown> | undefined;
      if (!finding.fieldId || !pageInfo?.id) throw new Error("No target field for this finding.");

      const siteInfo = pagesContext?.siteInfo as Record<string, unknown> | undefined;
      const language = (pageInfo.language as string) ?? "en";
      // For datasource fields, use the datasource item's ID; otherwise use the page ID.
      const targetItemId = finding.sourceItemId
        ? formatItemId(finding.sourceItemId)
        : formatItemId(pageInfo.id as string);
      const field = fieldsRef.current.find(
        (f) =>
          f.id === finding.fieldId && (f.sourceItemId ?? null) === (finding.sourceItemId ?? null),
      );
      const realFieldName = field?.baseName ?? field?.name;

      const state = realFieldName
        ? await fetchFieldState(client, contextId, targetItemId, realFieldName, language).catch(
            (err) => {
              console.warn("[content-intelligence] pre-save check unavailable:", err);
              return null;
            },
          )
        : null;
      if (state && state.value !== expected) throw new Error(conflictMessage);

      await client.mutate("xmc.pages.saveFields", {
        params: {
          path: { pageId: targetItemId },
          body: {
            fields: [{ id: finding.fieldId, value: next, originalValue: state?.value ?? expected }],
            language,
            site: (siteInfo?.name as string) ?? "",
            revision:
              state?.revision ?? (finding.sourceItemId ? undefined : (pageInfo.revision as string)),
            pageVersion: state?.version ?? (pageInfo.version as number) ?? 1,
          },
          query: { sitecoreContextId: contextId },
        },
      });

      // Keep the cached value in sync so later checks compare against what we wrote
      if (field) field.value = next;

      // Reload the editor canvas so the saved value is visible immediately (best-effort)
      try {
        await client.mutate("pages.reloadCanvas");
      } catch {
        /* not fatal */
      }
    },
    [client, pagesContext, contextId],
  );

  const applyFix = useCallback(
    async (finding: Finding) => {
      if (!finding.fieldId || finding.applyValue === undefined) return;
      setApplyingFixId(finding.id);
      setError(null);
      try {
        await writeField(
          finding,
          finding.currentValue ?? "",
          finding.applyValue,
          "This field was changed after the analysis ran. Re-analyze the page before applying this fix.",
        );
        // Mark applied and drop other findings for the same field — they're now stale.
        setAnalysis((prev) => {
          if (!prev) return prev;
          const fixedFieldName = finding.fieldName?.toLowerCase();
          const updated = prev.findings
            .map((f) => (f.id === finding.id ? { ...f, applied: true } : f))
            .filter(
              (f) =>
                f.id === finding.id ||
                !fixedFieldName ||
                !f.fieldName ||
                f.fieldName.toLowerCase() !== fixedFieldName,
            );
          return { ...prev, findings: updated };
        });
      } catch (err) {
        setError("Failed to apply fix: " + (err instanceof Error ? err.message : "Unknown error"));
      } finally {
        setApplyingFixId(null);
      }
    },
    [writeField],
  );

  /** Restores the value the field had before the fix was applied. */
  const undoFix = useCallback(
    async (finding: Finding) => {
      if (!finding.applied || !finding.fieldId || finding.applyValue === undefined) return;
      setApplyingFixId(finding.id);
      setError(null);
      try {
        await writeField(
          finding,
          finding.applyValue,
          finding.currentValue ?? "",
          "This field was edited after the fix was applied, so it can't be undone safely.",
        );
        setAnalysis((prev) =>
          prev
            ? {
                ...prev,
                findings: prev.findings.map((f) =>
                  f.id === finding.id ? { ...f, applied: false } : f,
                ),
              }
            : prev,
        );
      } catch (err) {
        setError("Failed to undo fix: " + (err instanceof Error ? err.message : "Unknown error"));
      } finally {
        setApplyingFixId(null);
      }
    },
    [writeField],
  );

  return {
    contextId,
    sdkReady,
    pagesContext,
    settings,
    analysis,
    analyzing,
    analyzeStep,
    applyingFixId,
    error,
    aiWarning,
    runAnalysis,
    applyFix,
    undoFix,
    handleSettingsSaved,
  };
}
