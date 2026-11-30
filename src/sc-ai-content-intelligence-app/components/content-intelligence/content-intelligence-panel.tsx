"use client";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalysisResults } from "@/components/content-intelligence/analysis-results";
import {
  AnalysisSkeleton,
  EmptyState,
  PanelLoadingSpinner,
} from "@/components/content-intelligence/analysis-states";
import { SettingsPanel } from "@/components/content-intelligence/settings-panel";
import { useContentAnalysis } from "@/hooks/use-content-analysis";
import { Settings, Sparkles } from "lucide-react";
import { useState } from "react";

const TABS = ["analysis", "settings"] as const;

export function ContentIntelligencePanel() {
  const [activeTab, setActiveTab] = useState<"analysis" | "settings">("analysis");
  const {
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
  } = useContentAnalysis();

  const pageInfo = pagesContext?.pageInfo as Record<string, unknown> | undefined;
  const siteInfo = pagesContext?.siteInfo as Record<string, unknown> | undefined;
  const template = pageInfo?.template as { name?: string } | undefined;
  const pageTitle =
    (pageInfo?.displayName as string) ||
    (pageInfo?.name as string) ||
    (pageInfo?.path as string) ||
    undefined;

  return (
    <Card style="outline" padding="md" className="w-full font-sans">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 rounded-md bg-primary-bg p-1.5">
              <Sparkles className="h-4 w-4 text-primary-fg" />
            </div>
            <div>
              <CardTitle className="text-sm leading-tight font-semibold">
                AI Content Intelligence
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                SEO, accessibility &amp; editorial quality analysis
              </CardDescription>
            </div>
          </div>
          <Badge colorScheme="primary" size="sm">
            v{process.env.NEXT_PUBLIC_APP_VERSION}
          </Badge>
        </div>

        {pageInfo && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border pt-2.5">
            {typeof siteInfo?.name === "string" && siteInfo.name && (
              <Badge colorScheme="neutral" size="sm">
                {siteInfo.name}
              </Badge>
            )}
            {template?.name && (
              <Badge colorScheme="neutral" size="sm">
                {template.name}
              </Badge>
            )}
            {typeof pageInfo.language === "string" && pageInfo.language && (
              <Badge colorScheme="neutral" size="sm">
                {pageInfo.language.toUpperCase()}
              </Badge>
            )}
            {typeof pageInfo.version === "number" && pageInfo.version && (
              <Badge colorScheme="neutral" size="sm">
                v{String(pageInfo.version)}
              </Badge>
            )}
          </div>
        )}

        {/* Tab navigation */}
        <div
          role="tablist"
          aria-label="AI Content Intelligence"
          className="mt-2.5 flex border-b border-border pt-0.5"
          onKeyDown={(e) => {
            // WAI-ARIA tabs pattern: arrow keys move between tabs
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const next = activeTab === "analysis" ? "settings" : "analysis";
            setActiveTab(next);
            document.getElementById(`ci-tab-${next}`)?.focus();
          }}
        >
          {TABS.map((tab) => (
            <button
              key={tab}
              id={`ci-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls="ci-tabpanel"
              tabIndex={activeTab === tab ? 0 : -1}
              onClick={() => setActiveTab(tab)}
              className={`-mb-px flex items-center gap-1 border-b-2 px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === tab
                  ? "border-primary text-primary-fg"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab === "settings" && <Settings className="h-3 w-3" />}
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent
        id="ci-tabpanel"
        role="tabpanel"
        aria-labelledby={`ci-tab-${activeTab}`}
        className="space-y-4 pt-0"
      >
        {activeTab === "settings" ? (
          <SettingsPanel contextId={contextId} onSettingsSaved={handleSettingsSaved} />
        ) : (
          <>
            {error && (
              <Alert variant="danger">
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {aiWarning && !analyzing && (
              <Alert variant="warning">
                <AlertTitle>AI analysis unavailable — showing rules-only results</AlertTitle>
                <AlertDescription>{aiWarning}</AlertDescription>
              </Alert>
            )}

            {!settings.settingsItemId && (
              <Alert variant="warning">
                <AlertTitle>Module not configured</AlertTitle>
                <AlertDescription>
                  AI Content Intelligence has not been set up yet. Using built-in defaults.{" "}
                  <button
                    onClick={() => setActiveTab("settings")}
                    className="font-medium underline"
                  >
                    Go to Settings to initialize
                  </button>
                </AlertDescription>
              </Alert>
            )}

            {settings.settingsItemId && !settings.enableAIAnalysis && (
              <Alert variant="default">
                <AlertTitle>AI analysis disabled</AlertTitle>
                <AlertDescription>
                  Rules-based analysis will still run.{" "}
                  <button
                    onClick={() => setActiveTab("settings")}
                    className="text-primary-fg underline"
                  >
                    Enable in Settings
                  </button>
                </AlertDescription>
              </Alert>
            )}

            {!sdkReady && !analyzing && <PanelLoadingSpinner />}

            {sdkReady && !pageInfo && !analyzing && (
              <Alert variant="default">
                <AlertTitle>No page selected</AlertTitle>
                <AlertDescription>
                  Open a page in Sitecore Pages to begin analysis.
                </AlertDescription>
              </Alert>
            )}

            {analyzing && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 rounded-md bg-primary-bg px-3 py-2.5 text-sm text-primary-fg">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                  <span className="font-medium">{analyzeStep || "Analyzing…"}</span>
                </div>
                <AnalysisSkeleton />
              </div>
            )}

            {sdkReady && !analyzing && !analysis && pageInfo && (
              <EmptyState onAnalyze={runAnalysis} loading={analyzing} pageTitle={pageTitle} />
            )}

            {!analyzing && analysis && (
              <AnalysisResults
                analysis={analysis}
                layoutJson={(pageInfo?.presentationDetails as string) || undefined}
                onReanalyze={runAnalysis}
                reanalyzing={analyzing}
                onApplyFix={applyFix}
                onUndoFix={undoFix}
                applyingFixId={applyingFixId}
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
