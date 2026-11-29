import React from "react";
import { calculateRevenueSplit } from "../core/artifacts";
import {
  createCreatorMarketplaceCodePlugin,
  type GameHarnessFulfillmentOptions,
  type MurderMysteryValidatorOptions,
} from "../plugins/creator-marketplace";
import type { ReactCodePlugin } from "./PluginWidgetSlot";

function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function createCreatorMarketplaceReactPlugin(options?: {
  validator?: MurderMysteryValidatorOptions;
  fulfillment?: GameHarnessFulfillmentOptions;
}): ReactCodePlugin {
  const codePlugin = createCreatorMarketplaceCodePlugin(options);

  return {
    ...codePlugin,
    reactWidgets: [
      {
        id: "creator-revenue-split-card",
        slot: "document_sidebar",
        title: "Creator Revenue Split & Payouts",
        visibleToProfiles: ["admin", "basic"],
        render: ({ document }) => {
          const commerce = document?.commerce;
          if (!commerce) {
            return (
              <div data-testid="creator-revenue-split-card" style={{ fontSize: 12, opacity: 0.78 }}>
                Marketplace pricing is not enabled on this submission yet. Enable pricing in the Files &amp; Zip Bundles panel to configure creator payouts.
              </div>
            );
          }
          const split = calculateRevenueSplit(commerce.priceCents, commerce.platformFeeBps);
          return (
            <div
              data-testid="creator-revenue-split-card"
              style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Storefront Price</span>
                <strong>{formatUsd(split.grossCents)}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Platform Fee ({split.platformFeePercent}%)</span>
                <span>-{formatUsd(split.platformFeeCents)}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: 6,
                  borderTop: "1px solid var(--ow-border, #e2e8f0)",
                  color: "#15803d",
                  fontWeight: 700,
                }}
              >
                <span>Creator Payout ({split.creatorPercent}%)</span>
                <span>{formatUsd(split.creatorNetCents)}</span>
              </div>
              <div style={{ fontSize: 11, opacity: 0.8 }}>
                Payout Account:{" "}
                <strong>{commerce.creatorPayoutStatus ?? "unlinked"}</strong>
              </div>
            </div>
          );
        },
      },
      {
        id: "murder-mystery-manifest-inspector",
        slot: "document_footer",
        title: "Murder Mystery Manifest & Game Harness Embed",
        visibleToProfiles: ["admin", "basic"],
        render: ({ document }) => {
          const primaryArtifact = (document?.artifacts ?? []).find(
            (a) => a.validation?.extractedManifest
          );
          const manifest = primaryArtifact?.validation?.extractedManifest as
            | {
                title?: string;
                synopsis?: string;
                difficulty?: string;
                estimatedMinutes?: number;
                suspects?: Array<{ id: string; name: string; role: string }>;
                clues?: Array<{ id: string; title: string; file?: string }>;
              }
            | undefined;

          if (!manifest && !document?.fulfillment) {
            return (
              <div data-testid="murder-mystery-manifest-inspector" style={{ fontSize: 12, opacity: 0.78 }}>
                Upload a Murder Mystery .zip bundle containing <code>manifest.json</code> to inspect suspects, clues, and game harness embed readiness.
              </div>
            );
          }

          return (
            <div
              data-testid="murder-mystery-manifest-inspector"
              style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}
            >
              {manifest ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ fontWeight: 700 }}>
                    {manifest.title} ({manifest.difficulty ?? "standard"}
                    {manifest.estimatedMinutes ? ` · ${manifest.estimatedMinutes} min` : ""})
                  </div>
                  <div style={{ opacity: 0.85 }}>{manifest.synopsis}</div>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
                    <span>
                      <strong>Suspects:</strong> {manifest.suspects?.length ?? 0}
                    </span>
                    <span>
                      <strong>Clues:</strong> {manifest.clues?.length ?? 0}
                    </span>
                  </div>
                </div>
              ) : null}

              {document?.fulfillment ? (
                <div
                  style={{
                    padding: 8,
                    borderRadius: 8,
                    border: "1px solid #16a34a",
                    background: "rgba(22, 163, 74, 0.08)",
                  }}
                >
                  <div>
                    <strong>{document.fulfillment.targetName}:</strong>{" "}
                    <span>{document.fulfillment.status.toUpperCase()}</span>
                  </div>
                  {document.fulfillment.embedUrl ? (
                    <div style={{ fontSize: 11, marginTop: 2 }}>
                      Embed Endpoint: <code>{document.fulfillment.embedUrl}</code>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        },
      },
    ],
  };
}
