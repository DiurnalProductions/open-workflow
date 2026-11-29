import React, { useState } from "react";
import { calculateRevenueSplit } from "../core/artifacts";
import type {
  SubmissionCommerceConfig,
  WorkflowArtifact,
  WorkflowDocument,
} from "../core/types";

export interface ArtifactBundlePanelProps {
  document: WorkflowDocument;
  canEdit: boolean;
  canManageCommerce: boolean;
  onUploadArtifact: (input: {
    filename: string;
    mimeType: string;
    fileBase64: string;
  }) => Promise<void>;
  onUploadFileBundle: (input: {
    bundleFilename: string;
    files: Array<{ path: string; mimeType: string; fileBase64: string }>;
  }) => Promise<void>;
  onRemoveArtifact: (artifactId: string) => Promise<void>;
  onUpdateCommerce: (commerce: Partial<SubmissionCommerceConfig>) => Promise<void>;
  onConnectPayoutAccount?: () => Promise<void>;
  onDownloadArtifact?: (artifact: WorkflowArtifact) => void;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function readFileAsBase64(file: File): Promise<string> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer().then(arrayBufferToBase64);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const idx = raw.indexOf(",");
      resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

export function ArtifactBundlePanel({
  document,
  canEdit,
  canManageCommerce,
  onUploadArtifact,
  onUploadFileBundle,
  onRemoveArtifact,
  onUpdateCommerce,
  onConnectPayoutAccount,
  onDownloadArtifact,
}: ArtifactBundlePanelProps) {
  const [expandedArtifactId, setExpandedArtifactId] = useState<string | null>(null);
  const [previewEntryPath, setPreviewEntryPath] = useState<string | null>(null);
  const [bundleName, setBundleName] = useState("");
  const [uploading, setUploading] = useState(false);

  const commerce = document.commerce;
  const [priceUsd, setPriceUsd] = useState(
    commerce ? (commerce.priceCents / 100).toFixed(2) : "14.99"
  );
  const [feePercent, setFeePercent] = useState(
    commerce ? (commerce.platformFeeBps / 100).toFixed(1) : "10.0"
  );

  const artifacts = document.artifacts ?? [];

  const handleSingleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fileBase64 = await readFileAsBase64(file);
      await onUploadArtifact({
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        fileBase64,
      });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleMultiFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    setUploading(true);
    try {
      const files: Array<{ path: string; mimeType: string; fileBase64: string }> = [];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const fileBase64 = await readFileAsBase64(f);
        files.push({
          path: rel,
          mimeType: f.type || "application/octet-stream",
          fileBase64,
        });
      }
      await onUploadFileBundle({
        bundleFilename: bundleName.trim() || `${document.identifier.toLowerCase()}-bundle.zip`,
        files,
      });
      setBundleName("");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const parsedPriceCents = Math.max(0, Math.round((Number(priceUsd) || 0) * 100));
  const parsedFeeBps = Math.min(5000, Math.max(0, Math.round((Number(feePercent) || 0) * 100)));
  const previewSplit = calculateRevenueSplit(parsedPriceCents, parsedFeeBps);

  return (
    <div
      data-testid="artifact-bundle-panel"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        padding: 14,
        borderRadius: 10,
        border: "1px solid var(--ow-border, #e2e8f0)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
            Files &amp; Zip Bundles ({artifacts.length})
          </h3>
          <div style={{ fontSize: 12, opacity: 0.78 }}>
            Submission type: <code>{document.submissionKind ?? "document"}</code> · Upload a single <code>.zip</code> archive, individual files, or pack multiple files into a versioned bundle.
          </div>
        </div>
      </div>

      {document.fulfillment ? (
        <div
          data-testid="fulfillment-status-banner"
          style={{
            padding: 10,
            borderRadius: 8,
            border:
              document.fulfillment.status === "embedded"
                ? "1px solid #16a34a"
                : "1px solid #d97706",
            background:
              document.fulfillment.status === "embedded"
                ? "rgba(22, 163, 74, 0.08)"
                : "rgba(217, 119, 6, 0.08)",
            fontSize: 12,
          }}
        >
          <strong>{document.fulfillment.targetName}</strong> · Status:{" "}
          <strong>{document.fulfillment.status.toUpperCase()}</strong>
          {document.fulfillment.embedUrl ? (
            <span>
              {" "}
              · Embed: <code>{document.fulfillment.embedUrl}</code>
            </span>
          ) : null}
          {document.fulfillment.error ? (
            <div style={{ color: "#b91c1c", marginTop: 4 }}>{document.fulfillment.error}</div>
          ) : null}
        </div>
      ) : null}

      {canEdit ? (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <label
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: "1px solid #0284c7",
              background: "#0284c7",
              color: "#ffffff",
              fontSize: 12,
              fontWeight: 700,
              cursor: uploading ? "wait" : "pointer",
            }}
          >
            {uploading ? "Uploading..." : "Upload .zip or File"}
            <input
              type="file"
              data-testid="artifact-file-input"
              disabled={uploading}
              onChange={handleSingleFileChange}
              style={{ display: "none" }}
            />
          </label>

          <input
            type="text"
            aria-label="Bundle zip name"
            placeholder="Optional bundle name (e.g. manor-mystery.zip)"
            value={bundleName}
            onChange={(e) => setBundleName(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid var(--ow-border, #cbd5e1)",
              fontSize: 12,
              background: "transparent",
              color: "inherit",
            }}
          />

          <label
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: "1px solid var(--ow-border, #cbd5e1)",
              fontSize: 12,
              fontWeight: 600,
              cursor: uploading ? "wait" : "pointer",
            }}
          >
            Pack Multi-File Collection into .zip
            <input
              type="file"
              multiple
              data-testid="artifact-bundle-input"
              disabled={uploading}
              onChange={handleMultiFileChange}
              style={{ display: "none" }}
            />
          </label>
        </div>
      ) : null}

      {artifacts.length === 0 ? (
        <div style={{ fontSize: 12, opacity: 0.72 }}>
          No files or zip bundles attached yet.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {artifacts.map((art) => {
            const isExpanded = expandedArtifactId === art.id;
            const entries = art.archiveEntries ?? [];
            const val = art.validation;
            return (
              <div
                key={art.id}
                data-testid={`artifact-row-${art.id}`}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  border: "1px solid var(--ow-border, #e2e8f0)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
                    <strong>{art.filename}</strong>
                    <span style={{ fontSize: 11, opacity: 0.75 }}>
                      v{art.versionNumber} · {formatBytes(art.sizeBytes)} · <code>sha256:{art.sha256.slice(0, 10)}</code>
                    </span>
                    {val ? (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: val.valid ? "#dcfce7" : "#fee2e2",
                          color: val.valid ? "#166534" : "#991b1b",
                        }}
                      >
                        {val.valid ? "Validation Passed" : "Validation Failed"}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {entries.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setExpandedArtifactId(isExpanded ? null : art.id)}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 6,
                          border: "1px solid var(--ow-border, #cbd5e1)",
                          background: "transparent",
                          color: "inherit",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        {isExpanded ? `Hide Entries (${entries.length})` : `Inspect Zip (${entries.length} files)`}
                      </button>
                    ) : null}
                    {onDownloadArtifact ? (
                      <button
                        type="button"
                        onClick={() => onDownloadArtifact(art)}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 6,
                          border: "1px solid var(--ow-border, #cbd5e1)",
                          background: "transparent",
                          color: "inherit",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Download
                      </button>
                    ) : null}
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => onRemoveArtifact(art.id)}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 6,
                          border: "1px solid #ef4444",
                          background: "transparent",
                          color: "#dc2626",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                </div>

                {val && val.issues.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                    {val.issues.map((iss, idx) => (
                      <li
                        key={`${art.id}-iss-${idx}`}
                        style={{
                          color:
                            iss.severity === "error"
                              ? "#b91c1c"
                              : iss.severity === "warning"
                                ? "#b45309"
                                : "inherit",
                        }}
                      >
                        <strong>[{iss.severity.toUpperCase()}]</strong>{" "}
                        {iss.path ? <code>{iss.path}: </code> : null}
                        {iss.message}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {isExpanded && entries.length > 0 ? (
                  <div
                    data-testid="archive-entries-list"
                    style={{
                      marginTop: 4,
                      padding: 8,
                      borderRadius: 6,
                      background: "rgba(148, 163, 184, 0.08)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      fontSize: 12,
                    }}
                  >
                    {entries.map((entry) => (
                      <div key={entry.path} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <span>
                            <code>{entry.path}</code> ({formatBytes(entry.sizeBytes)})
                          </span>
                          {entry.previewText ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewEntryPath(
                                  previewEntryPath === `${art.id}:${entry.path}`
                                    ? null
                                    : `${art.id}:${entry.path}`
                                )
                              }
                              style={{
                                padding: "2px 6px",
                                borderRadius: 4,
                                border: "1px solid var(--ow-border, #cbd5e1)",
                                background: "transparent",
                                color: "inherit",
                                fontSize: 11,
                                cursor: "pointer",
                              }}
                            >
                              {previewEntryPath === `${art.id}:${entry.path}` ? "Hide Preview" : "Preview"}
                            </button>
                          ) : null}
                        </div>
                        {previewEntryPath === `${art.id}:${entry.path}` && entry.previewText ? (
                          <pre
                            style={{
                              margin: 0,
                              padding: 8,
                              borderRadius: 6,
                              background: "rgba(15, 23, 42, 0.08)",
                              overflowX: "auto",
                              maxHeight: 180,
                              fontSize: 11,
                            }}
                          >
                            {entry.previewText}
                          </pre>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {canManageCommerce ? (
        <div
          data-testid="commerce-config-bar"
          style={{
            marginTop: 4,
            paddingTop: 10,
            borderTop: "1px solid var(--ow-border, #e2e8f0)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 700 }}>Marketplace Pricing &amp; Creator Revenue Split</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <span>Price (USD):</span>
              <input
                type="number"
                step="0.01"
                min="0"
                aria-label="Storefront price USD"
                value={priceUsd}
                onChange={(e) => setPriceUsd(e.target.value)}
                style={{
                  width: 84,
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid var(--ow-border, #cbd5e1)",
                  background: "transparent",
                  color: "inherit",
                }}
              />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <span>Platform Fee (%):</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="50"
                aria-label="Platform fee percent"
                value={feePercent}
                onChange={(e) => setFeePercent(e.target.value)}
                style={{
                  width: 68,
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid var(--ow-border, #cbd5e1)",
                  background: "transparent",
                  color: "inherit",
                }}
              />
            </label>
            <span>
              Creator nets <strong>${(previewSplit.creatorNetCents / 100).toFixed(2)}</strong> ({previewSplit.creatorPercent}%)
            </span>
            <button
              type="button"
              data-testid="save-commerce-btn"
              onClick={() =>
                onUpdateCommerce({
                  enabled: true,
                  priceCents: parsedPriceCents,
                  platformFeeBps: parsedFeeBps,
                })
              }
              style={{
                padding: "5px 10px",
                borderRadius: 6,
                border: "none",
                background: "#0f172a",
                color: "#ffffff",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Save Pricing
            </button>
            {onConnectPayoutAccount ? (
              <button
                type="button"
                data-testid="connect-payout-btn"
                onClick={() => onConnectPayoutAccount()}
                style={{
                  padding: "5px 10px",
                  borderRadius: 6,
                  border: "1px solid #0284c7",
                  background: "transparent",
                  color: "#0284c7",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {commerce?.creatorPayoutStatus === "active"
                  ? "Stripe Payout Connected"
                  : "Connect Stripe Payout Account"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
