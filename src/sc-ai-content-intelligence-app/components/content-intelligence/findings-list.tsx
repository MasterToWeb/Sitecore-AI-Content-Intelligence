"use client";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { Finding, Severity } from "@/lib/content-intelligence/types";
import {
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Pencil,
  Sparkles,
  Undo2,
} from "lucide-react";
import { copyToClipboard } from "@/lib/clipboard";
import { useState } from "react";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getSeverityColorScheme(s: Severity): "danger" | "warning" | "primary" {
  if (s === "critical") return "danger";
  if (s === "warning") return "warning";
  return "primary";
}

function getSeverityAlertVariant(s: Severity): "danger" | "warning" | "default" {
  if (s === "critical") return "danger";
  if (s === "warning") return "warning";
  return "default";
}

function getSeverityLabel(s: Severity): string {
  if (s === "critical") return "Critical";
  if (s === "warning") return "Warning";
  return "Suggestion";
}

function getCategoryLabel(category: Finding["category"]): string {
  const map: Record<Finding["category"], string> = {
    accessibility: "Accessibility",
    seo: "SEO",
    readability: "Readability",
    completeness: "Completeness",
    governance: "Governance",
  };
  return map[category];
}

/** Strip HTML tags for display — the raw HTML is preserved in the finding for apply. */
function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Single finding card ──────────────────────────────────────────────────────

function FindingCard({
  finding,
  onApplyFix,
  onUndoFix,
  applyingFixId,
}: {
  finding: Finding;
  onApplyFix?: (finding: Finding) => Promise<void>;
  onUndoFix?: (finding: Finding) => Promise<void>;
  applyingFixId: string | null;
}) {
  const [openState, setOpen] = useState(false);
  // Applied findings are always collapsed
  const open = openState && !finding.applied;
  const [copied, setCopied] = useState(false);

  const handleCopy = async (text: string) => {
    await copyToClipboard(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isApplying = applyingFixId === finding.id;
  const canApply = !!finding.fieldId && finding.applyValue !== undefined && !finding.applied;

  // Display version of applyValue — strip HTML tags so raw markup isn't shown
  const applyValueDisplay = finding.applyValue ? stripHtml(finding.applyValue) : undefined;
  const applyValueIsHtml = !!finding.applyValue && finding.applyValue !== applyValueDisplay;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <div className="flex cursor-pointer items-start justify-between gap-2 rounded-lg px-4 py-3 transition-colors hover:bg-muted/50">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              {finding.applied ? (
                // Replace severity badge with green "Fixed" badge
                <Badge colorScheme="success" size="sm" variant="bold">
                  <CheckCircle className="!h-2.5 !w-2.5" />
                  Fixed
                </Badge>
              ) : (
                <Badge
                  colorScheme={getSeverityColorScheme(finding.severity)}
                  size="sm"
                  variant="bold"
                >
                  {getSeverityLabel(finding.severity)}
                </Badge>
              )}
              <Badge colorScheme="neutral" size="sm">
                {getCategoryLabel(finding.category)}
              </Badge>
              {finding.source === "ai" && (
                <Badge colorScheme="primary" size="sm">
                  <Sparkles className="!h-2.5 !w-2.5" />
                  AI
                </Badge>
              )}
              {finding.fieldName && (
                <Badge colorScheme="neutral" size="sm">
                  <Pencil className="!h-2.5 !w-2.5" />
                  {finding.fieldName}
                </Badge>
              )}
            </div>
            <p className="text-sm leading-snug font-medium">{finding.title}</p>
          </div>
          <div className="mt-1 flex shrink-0 items-center gap-2">
            {finding.applied && onUndoFix && (
              <Button
                size="xs"
                variant="outline"
                colorScheme="neutral"
                disabled={isApplying}
                aria-label={`Undo fix: ${finding.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void onUndoFix(finding);
                }}
              >
                {isApplying ? (
                  <Loader2 className="!h-3 !w-3 animate-spin" />
                ) : (
                  <Undo2 className="!h-3 !w-3" />
                )}
                Undo
              </Button>
            )}
            {open ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="space-y-3 px-4 pb-4">
          {/* Current value */}
          {finding.currentValue !== undefined && finding.currentValue !== "" && (
            <div className="rounded-md bg-muted px-3 py-2">
              <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Current field value
              </p>
              <p className="font-mono text-sm break-all">{finding.currentValue}</p>
            </div>
          )}

          {/* Evidence */}
          <div className="rounded-md bg-muted px-3 py-2">
            <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Evidence
            </p>
            <p className="text-sm">{finding.evidence}</p>
          </div>

          {/* Standard */}
          {finding.standard && (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold">Standard: </span>
              {finding.standard}
            </p>
          )}

          {/* Rationale */}
          <div>
            <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Why it matters
            </p>
            <p className="text-sm text-muted-foreground">{finding.rationale}</p>
          </div>

          {/* Suggested fix */}
          <div>
            <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Suggested fix
            </p>
            <p className="text-sm">{finding.suggestedFix}</p>
          </div>

          {/* AI rewrite + actions */}
          {finding.applyValue !== undefined && (
            <div
              className={`space-y-2 rounded-lg border p-3 ${finding.applied ? "border-success-200 bg-success-bg" : "border-primary-200 bg-primary-bg"}`}
            >
              <div className="flex items-center gap-1.5">
                {finding.applied ? (
                  <CheckCircle className="h-3.5 w-3.5 text-success-fg" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-primary-fg" />
                )}
                <p
                  className={`text-xs font-semibold tracking-wide uppercase ${finding.applied ? "text-success-fg" : "text-primary-fg"}`}
                >
                  {finding.applied
                    ? "Applied to Sitecore"
                    : finding.source === "ai"
                      ? "AI Suggested Rewrite"
                      : "Suggested Field Value"}
                </p>
                {!finding.applied && (
                  <Badge colorScheme="primary" size="sm">
                    {finding.confidence.charAt(0).toUpperCase() + finding.confidence.slice(1)}{" "}
                    confidence
                  </Badge>
                )}
              </div>

              {/* Display text only — HTML tags stripped for readability */}
              <pre
                className={`font-sans text-sm leading-relaxed whitespace-pre-wrap ${finding.applied ? "text-success-fg" : "text-primary-fg"}`}
              >
                {applyValueDisplay}
              </pre>
              {applyValueIsHtml && !finding.applied && (
                <p className="text-xs text-muted-foreground">
                  HTML formatting preserved when applied to Sitecore.
                </p>
              )}

              {!finding.applied && (
                <div className="flex flex-wrap gap-2">
                  {/* Copy button — copies raw HTML if present */}
                  <Button
                    size="xs"
                    variant="outline"
                    colorScheme="primary"
                    onClick={() => handleCopy(finding.applyValue!)}
                  >
                    <Copy className="!h-3 !w-3" />
                    {copied ? "Copied!" : "Copy"}
                  </Button>

                  {/* Apply Fix — writes directly to the Sitecore field */}
                  {canApply && onApplyFix && (
                    <Button
                      size="xs"
                      variant="default"
                      colorScheme="primary"
                      disabled={isApplying}
                      onClick={() => onApplyFix(finding)}
                    >
                      {isApplying ? (
                        <>
                          <Loader2 className="!h-3 !w-3 animate-spin" />
                          Saving…
                        </>
                      ) : (
                        <>
                          <Pencil className="!h-3 !w-3" />
                          Apply Fix
                        </>
                      )}
                    </Button>
                  )}
                </div>
              )}

              {canApply && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium">Field:</span>{" "}
                  <span className="font-mono">{finding.fieldName}</span>
                  {" — "}Apply Fix writes this value directly to the Sitecore field.
                </p>
              )}

              {!canApply && !finding.applied && finding.applyValue !== undefined && (
                <p className="text-xs text-muted-foreground">
                  This field could not be matched to a Sitecore field ID. Use the Copy button and
                  paste manually.
                </p>
              )}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

// ─── Severity group ───────────────────────────────────────────────────────────

function SeverityGroup({
  severity,
  findings,
  onApplyFix,
  onUndoFix,
  applyingFixId,
}: {
  severity: Severity;
  findings: Finding[];
  onApplyFix?: (finding: Finding) => Promise<void>;
  onUndoFix?: (finding: Finding) => Promise<void>;
  applyingFixId: string | null;
}) {
  if (findings.length === 0) return null;

  const open = findings.filter((f) => !f.applied).length;
  const fixed = findings.filter((f) => f.applied).length;

  return (
    <div className="space-y-1">
      <Alert variant={open > 0 ? getSeverityAlertVariant(severity) : "success"} className="mb-2">
        <AlertTitle>
          {getSeverityLabel(severity)} ({open > 0 ? open : `all ${fixed} fixed`})
        </AlertTitle>
        <AlertDescription>
          {open > 0 &&
            severity === "critical" &&
            "These issues must be resolved before publishing."}
          {open > 0 &&
            severity === "warning" &&
            "These issues should be addressed to improve quality."}
          {open > 0 && severity === "suggestion" && "Optional improvements to enhance content."}
          {open === 0 && `All ${getSeverityLabel(severity).toLowerCase()} issues have been fixed.`}
        </AlertDescription>
      </Alert>
      <div className="divide-y divide-border overflow-hidden rounded-lg border">
        {findings.map((f) => (
          <FindingCard
            key={f.id}
            finding={f}
            onApplyFix={onApplyFix}
            onUndoFix={onUndoFix}
            applyingFixId={applyingFixId}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Public component ─────────────────────────────────────────────────────────

export function FindingsList({
  findings,
  onApplyFix,
  onUndoFix,
  applyingFixId,
}: {
  findings: Finding[];
  onApplyFix?: (finding: Finding) => Promise<void>;
  onUndoFix?: (finding: Finding) => Promise<void>;
  applyingFixId: string | null;
}) {
  const critical = findings.filter((f) => f.severity === "critical");
  const warnings = findings.filter((f) => f.severity === "warning");
  const suggestions = findings.filter((f) => f.severity === "suggestion");

  if (findings.length === 0) {
    return (
      <Alert variant="success">
        <AlertTitle>No issues found</AlertTitle>
        <AlertDescription>This page passed all content quality checks.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <SeverityGroup
        severity="critical"
        findings={critical}
        onApplyFix={onApplyFix}
        onUndoFix={onUndoFix}
        applyingFixId={applyingFixId}
      />
      <SeverityGroup
        severity="warning"
        findings={warnings}
        onApplyFix={onApplyFix}
        onUndoFix={onUndoFix}
        applyingFixId={applyingFixId}
      />
      <SeverityGroup
        severity="suggestion"
        findings={suggestions}
        onApplyFix={onApplyFix}
        onUndoFix={onUndoFix}
        applyingFixId={applyingFixId}
      />
    </div>
  );
}
