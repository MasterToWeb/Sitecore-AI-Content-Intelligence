"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { CategoryBars, ScoreRing } from "@/components/content-intelligence/score-display";
import { FindingsList } from "@/components/content-intelligence/findings-list";
import { QualityBanner } from "@/components/content-intelligence/analysis-states";
import { copyToClipboard as copyToClipboardWithFallback } from "@/lib/clipboard";
import type { ContentAnalysis, Finding } from "@/lib/content-intelligence/types";
import {
  AlertTriangle,
  BarChart2,
  CheckCircle,
  Download,
  FileSearch,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useState } from "react";

// Downloads are blocked in sandboxed iframes (no allow-downloads flag),
// so layout JSON is shown inline with a copy-to-clipboard button.
function prettyLayoutJson(layoutJson: string): string {
  try {
    return JSON.stringify(JSON.parse(layoutJson), null, 2);
  } catch {
    return layoutJson;
  }
}

export function AnalysisResults({
  analysis,
  layoutJson,
  onReanalyze,
  reanalyzing,
  onApplyFix,
  onUndoFix,
  applyingFixId,
}: {
  analysis: ContentAnalysis;
  layoutJson?: string;
  onReanalyze: () => void;
  reanalyzing: boolean;
  onApplyFix: (finding: Finding) => Promise<void>;
  onUndoFix?: (finding: Finding) => Promise<void>;
  applyingFixId: string | null;
}) {
  const [showLayoutJson, setShowLayoutJson] = useState(false);
  const [copiedLayout, setCopiedLayout] = useState(false);

  const critical = analysis.findings.filter((f) => f.severity === "critical").length;
  const warnings = analysis.findings.filter((f) => f.severity === "warning").length;
  const suggestions = analysis.findings.filter((f) => f.severity === "suggestion").length;

  const prettyJson = layoutJson ? prettyLayoutJson(layoutJson) : null;

  const handleCopyLayoutJson = async () => {
    if (!prettyJson) return;
    await copyToClipboardWithFallback(prettyJson);
    setCopiedLayout(true);
    setTimeout(() => setCopiedLayout(false), 2000);
  };

  return (
    <div className="space-y-5">
      <QualityBanner analysis={analysis} />

      {/* Score ring */}
      <div className="rounded-lg border bg-muted/40 py-5">
        <ScoreRing score={analysis.overallScore} grade={analysis.grade} />
      </div>

      {/* Finding counts */}
      <div className="flex flex-wrap gap-2">
        {critical > 0 && (
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-danger-500" />
            <Badge colorScheme="danger">{critical} Critical</Badge>
          </div>
        )}
        {warnings > 0 && (
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-warning-500" />
            <Badge colorScheme="warning">
              {warnings} Warning{warnings > 1 ? "s" : ""}
            </Badge>
          </div>
        )}
        {suggestions > 0 && (
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-primary-fg" />
            <Badge colorScheme="primary">
              {suggestions} Suggestion{suggestions > 1 ? "s" : ""}
            </Badge>
          </div>
        )}
        {analysis.findings.length === 0 && (
          <div className="flex items-center gap-1.5">
            <CheckCircle className="h-3.5 w-3.5 text-success-500" />
            <Badge colorScheme="success">All checks passed</Badge>
          </div>
        )}
      </div>

      <Separator />

      {/* Category breakdown */}
      <div>
        <div className="mb-3 flex items-center gap-2">
          <BarChart2 className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">Category Breakdown</h3>
        </div>
        <CategoryBars categories={analysis.categories} />
      </div>

      <Separator />

      {/* Findings */}
      <div>
        <div className="mb-3 flex items-center gap-2">
          <FileSearch className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">Findings ({analysis.findings.length})</h3>
        </div>
        <FindingsList
          findings={analysis.findings}
          onApplyFix={onApplyFix}
          onUndoFix={onUndoFix}
          applyingFixId={applyingFixId}
        />
      </div>

      <Separator />

      {/* Footer: meta + actions */}
      <div className="space-y-3">
        <div className="divide-y divide-border rounded-lg border bg-muted/40 text-xs">
          {[
            { label: "Page", value: analysis.pageTitle, mono: true },
            { label: "Path", value: analysis.itemPath, mono: true, breakAll: true },
            { label: "Template", value: analysis.pageType },
            { label: "Language", value: analysis.language.toUpperCase() },
            { label: "Analyzed", value: analysis.analyzedAt.toLocaleTimeString() },
            {
              label: "AI",
              value: analysis.ai
                ? `${analysis.ai.provider === "openai" ? "OpenAI" : "Anthropic"} · ${analysis.ai.model}${analysis.ai.cached ? " (cached)" : ""}`
                : "Rules only",
              mono: !!analysis.ai,
            },
          ].map(({ label, value, mono, breakAll }) => (
            <div key={label} className="flex gap-2 px-3 py-1.5">
              <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
              <span
                className={`text-foreground ${mono ? "font-mono" : ""} ${breakAll ? "break-all" : "truncate"}`}
              >
                {value}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            colorScheme="primary"
            size="sm"
            onClick={onReanalyze}
            disabled={reanalyzing}
          >
            <RefreshCw className={`!h-3.5 !w-3.5 ${reanalyzing ? "animate-spin" : ""}`} />
            {reanalyzing ? "Re-analyzing…" : "Re-analyze"}
          </Button>
          {prettyJson && (
            <Button
              variant="outline"
              colorScheme="neutral"
              size="sm"
              onClick={() => setShowLayoutJson((v) => !v)}
            >
              <Download className="!h-3.5 !w-3.5" />
              {showLayoutJson ? "Hide Layout JSON" : "Layout JSON"}
            </Button>
          )}
        </div>

        {showLayoutJson && prettyJson && (
          <div className="overflow-hidden rounded-lg border bg-muted/40">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Layout JSON (presentationDetails)
              </span>
              <Button
                size="xs"
                variant="outline"
                colorScheme="neutral"
                onClick={handleCopyLayoutJson}
              >
                {copiedLayout ? "Copied!" : "Copy"}
              </Button>
            </div>
            <pre className="max-h-64 overflow-auto p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
              {prettyJson}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
