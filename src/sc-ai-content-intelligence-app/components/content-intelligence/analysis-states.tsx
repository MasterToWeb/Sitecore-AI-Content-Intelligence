"use client";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import type { ContentAnalysis } from "@/lib/content-intelligence/types";
import { Loader2, Sparkles } from "lucide-react";

export function PanelLoadingSpinner() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Connecting to Sitecore…</p>
    </div>
  );
}

export function AnalysisSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="h-[140px] w-[140px] rounded-full" />
        <Skeleton className="h-5 w-28" />
      </div>
      <Separator />
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="space-y-1.5">
            <div className="flex justify-between">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-8" />
            </div>
            <Skeleton className="h-1.5 w-full rounded-full" />
          </div>
        ))}
      </div>
      <Separator />
      <div className="space-y-2">
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function QualityBanner({ analysis }: { analysis: ContentAnalysis }) {
  const critical = analysis.findings.filter((f) => f.severity === "critical").length;
  const warnings = analysis.findings.filter((f) => f.severity === "warning").length;

  if (critical > 0) {
    return (
      <Alert variant="danger">
        <AlertTitle>
          {critical} critical issue{critical > 1 ? "s" : ""} — publishing not recommended
        </AlertTitle>
        <AlertDescription>
          Resolve the critical findings below before publishing this page.
        </AlertDescription>
      </Alert>
    );
  }
  if (warnings > 0) {
    return (
      <Alert variant="warning">
        <AlertTitle>
          {warnings} warning{warnings > 1 ? "s" : ""} — quality score is {analysis.overallScore}
        </AlertTitle>
        <AlertDescription>
          This page can publish, but addressing warnings will improve discoverability.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="success">
      <AlertTitle>Ready to publish</AlertTitle>
      <AlertDescription>
        No critical issues or warnings. Score: {analysis.overallScore}/100.
      </AlertDescription>
    </Alert>
  );
}

export function EmptyState({
  onAnalyze,
  loading,
  pageTitle,
}: {
  onAnalyze: () => void;
  loading: boolean;
  pageTitle?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-5 py-8 text-center">
      <div className="rounded-xl bg-primary-bg p-4">
        <Sparkles className="h-7 w-7 text-primary-fg" />
      </div>
      <div className="space-y-1.5">
        <h3 className="text-sm font-semibold">Ready to analyze</h3>
        {pageTitle && (
          <p className="max-w-[200px] truncate font-mono text-xs text-muted-foreground">
            {pageTitle}
          </p>
        )}
        <p className="max-w-[260px] text-xs leading-relaxed text-muted-foreground">
          Fetches live field values, runs deterministic rules, then uses AI to generate
          field-specific recommendations with one-click write-back.
        </p>
      </div>
      <Button onClick={onAnalyze} disabled={loading} colorScheme="primary" size="sm">
        <Sparkles className="!h-3.5 !w-3.5" />
        {loading ? "Analyzing…" : "Analyze Page"}
      </Button>
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {["Live fields", "Rules engine", "AI analysis", "Write-back"].map((step, i, arr) => (
          <span key={step} className="flex items-center gap-1.5">
            <span>{step}</span>
            {i < arr.length - 1 && <span className="text-border">›</span>}
          </span>
        ))}
      </div>
    </div>
  );
}
