import React, { useMemo, useState } from "react";
import { defaultExporterRegistry } from "../core/exporters";
import type { ExportFormat, PublicPortalData, PublicRelease } from "../core/types";
import { PluginWidgetSlot } from "./PluginWidgetSlot";

export interface PublicPortalViewProps {
  data: PublicPortalData;
  studioHref?: string;
  onDownloadExport?: (format: ExportFormat, release: PublicRelease) => void;
  onPurchaseRelease?: (release: PublicRelease) => void;
}

function triggerBrowserDownload(filename: string, mimeType: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function PublicPortalView({
  data,
  studioHref,
  onDownloadExport,
  onPurchaseRelease,
}: PublicPortalViewProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>(data.releases[0]?.documentId ?? "");
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.releases;
    return data.releases.filter(
      (r) =>
        r.identifier.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.stageName.toLowerCase().includes(q) ||
        r.cleanSections.some(
          (s) => s.heading.toLowerCase().includes(q) || s.body.toLowerCase().includes(q)
        ) ||
        r.publicHistory.some((h) => h.summary.toLowerCase().includes(q)) ||
        Object.entries(r.metadata).some(([k, v]) => `${k} ${String(v)}`.toLowerCase().includes(q))
    );
  }, [data.releases, search]);

  const active =
    filtered.find((r) => r.documentId === selectedId) ?? filtered[0] ?? null;

  const handleExport = async (format: ExportFormat, release: PublicRelease) => {
    setExportStatus(`Generating ${format.toUpperCase()}...`);
    try {
      if (onDownloadExport) {
        onDownloadExport(format, release);
        setExportStatus(null);
        return;
      }
      const res = await defaultExporterRegistry.exportPublicRelease(format, release);
      triggerBrowserDownload(res.filename, res.mimeType, res.bytes);
      setExportStatus(`Downloaded ${res.filename}`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : "Export failed");
    }
  };

  if (!data.tenant.publicPortalEnabled) {
    return (
      <div style={{ maxWidth: 840, margin: "40px auto", padding: 24, border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 16 }}>
        <h2 style={{ marginTop: 0 }}>Public Portal Disabled</h2>
        <p>This workspace does not currently expose a public legislative or document portal.</p>
      </div>
    );
  }

  return (
    <div className="ow-public-portal" style={{ maxWidth: 1120, margin: "0 auto", padding: "24px 16px", display: "flex", flexDirection: "column", gap: 20 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap", borderBottom: "1px solid var(--ow-border, #cbd5e1)", paddingBottom: 16 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#0284c7" }}>
            {data.tenant.name}
          </div>
          <h1 style={{ fontSize: 28, fontWeight: 800, margin: "4px 0" }}>
            {data.tenant.publicPortalTitle}
          </h1>
          <p style={{ margin: 0, opacity: 0.8, maxWidth: 700 }}>
            {data.tenant.publicPortalDescription}
          </p>
        </div>
        {studioHref ? (
          <a
            href={studioHref}
            style={{ padding: "8px 14px", borderRadius: 8, background: "#0369a1", color: "#fff", textDecoration: "none", fontWeight: 600, fontSize: 14 }}
          >
            Open Clerk & Workflow Studio
          </a>
        ) : null}
      </header>

      {data.publicWidgets && data.publicWidgets.length > 0 ? (
        <PluginWidgetSlot
          slot="public_banner"
          installedPlugins={[
            {
              id: "public-widgets",
              name: "Public Portal Widgets",
              version: "1.0.0",
              description: "Public widgets",
              enabled: true,
              widgets: data.publicWidgets,
            },
          ]}
          uiProfile="public"
        />
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(250px, 320px) 1fr", gap: 20, alignItems: "start" }}>
        <aside style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search published bills..."
            aria-label="Search published bills"
            style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
          />
          {filtered.length === 0 ? (
            <div style={{ fontSize: 13, opacity: 0.75, padding: 8 }}>No published clean documents match your search.</div>
          ) : (
            filtered.map((rel) => {
              const isSelected = active?.documentId === rel.documentId;
              return (
                <button
                  key={rel.documentId}
                  type="button"
                  onClick={() => setSelectedId(rel.documentId)}
                  style={{
                    textAlign: "left",
                    padding: 12,
                    borderRadius: 10,
                    border: isSelected ? "2px solid #0284c7" : "1px solid var(--ow-border, #e2e8f0)",
                    background: isSelected ? "rgba(2, 132, 199, 0.08)" : "transparent",
                    cursor: "pointer",
                    color: "inherit",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700, textTransform: "uppercase", opacity: 0.75 }}>
                    <span>{rel.identifier}</span>
                    <span>v{rel.publishedVersion}</span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>{rel.title}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "#e0f2fe", color: "#0369a1", fontWeight: 600 }}>
                      {rel.stageName}
                    </span>
                    {rel.activeVote ? (
                      <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "#dcfce7", color: "#166534", fontWeight: 700 }}>
                        Live Vote Open
                      </span>
                    ) : null}
                    {rel.fulfillment?.status === "embedded" ? (
                      <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "#ede9fe", color: "#5b21b6", fontWeight: 700 }}>
                        Embedded
                      </span>
                    ) : null}
                    {rel.commerce?.enabled ? (
                      <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "#fef3c7", color: "#92400e", fontWeight: 700 }}>
                        ${(rel.commerce.priceCents / 100).toFixed(2)}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </aside>

        <main>
          {!active ? (
            <div style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 24 }}>
              Select a published bill or document to view its clean text, certified history, and live votes.
            </div>
          ) : (
            <article style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 14, padding: 24, display: "flex", flexDirection: "column", gap: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderBottom: "1px solid var(--ow-border, #e2e8f0)", paddingBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "#0284c7" }}>
                    {active.identifier} · Certified Clean Release v{active.publishedVersion}
                  </div>
                  <h2 style={{ fontSize: 24, fontWeight: 800, margin: "4px 0" }}>{active.title}</h2>
                  {active.subtitle ? <p style={{ margin: 0, opacity: 0.8 }}>{active.subtitle}</p> : null}
                  <div style={{ fontSize: 12, opacity: 0.7, marginTop: 6 }}>
                    Status: {active.statusLabel} · Published by {active.publishedByName} ({active.publishedAt.slice(0, 10)})
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "flex-start" }}>
                  {active.commerce?.enabled && onPurchaseRelease ? (
                    <button
                      type="button"
                      data-testid="purchase-release-btn"
                      onClick={() => onPurchaseRelease(active)}
                      style={{ padding: "6px 12px", borderRadius: 8, border: "none", background: "#16a34a", color: "#ffffff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      Purchase (${(active.commerce.priceCents / 100).toFixed(2)})
                    </button>
                  ) : null}
                  {(["pdf", "docx", "md", "txt"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleExport(fmt, active)}
                      style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", fontSize: 12, fontWeight: 600, cursor: "pointer", color: "inherit" }}
                    >
                      Export {fmt.toUpperCase()}
                    </button>
                  ))}
                  {active.githubMirrorUrl ? (
                    <a
                      href={active.githubMirrorUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #0284c7", color: "#0284c7", textDecoration: "none", fontSize: 12, fontWeight: 600 }}
                    >
                      GitHub Mirror
                    </a>
                  ) : null}
                </div>
              </div>

              {exportStatus ? (
                <div style={{ fontSize: 12, padding: "6px 10px", borderRadius: 8, background: "rgba(2, 132, 199, 0.1)" }}>
                  {exportStatus}
                </div>
              ) : null}

              {active.artifacts && active.artifacts.length > 0 ? (
                <section
                  data-testid="public-release-artifacts"
                  style={{ border: "1px solid var(--ow-border, #e2e8f0)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}
                >
                  <div style={{ fontWeight: 700 }}>
                    Verified Release Artifacts ({active.artifacts.length})
                    {active.fulfillment?.status === "embedded" ? ` · ${active.fulfillment.targetName} Embedded` : ""}
                  </div>
                  {active.artifacts.map((art) => (
                    <div key={art.id} style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
                      <span>
                        <strong>{art.filename}</strong> ({art.archiveEntries?.length ?? 0} archived files)
                      </span>
                      <code>sha256:{art.sha256.slice(0, 14)}</code>
                    </div>
                  ))}
                </section>
              ) : null}

              {active.activeVote ? (
                <section style={{ border: "1px solid #86efac", borderRadius: 12, padding: 16, background: "rgba(34, 197, 94, 0.08)" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "#15803d" }}>
                    Live Chamber Roll-Call Vote
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>{active.activeVote.question}</div>
                  <div style={{ display: "flex", gap: 16, marginTop: 10, fontWeight: 700, fontSize: 15 }}>
                    <span style={{ color: "#15803d" }}>
                      Yea: {active.activeVote.ballots.filter((b) => b.choice === "yea").length}
                    </span>
                    <span style={{ color: "#b91c1c" }}>
                      Nay: {active.activeVote.ballots.filter((b) => b.choice === "nay").length}
                    </span>
                    <span style={{ opacity: 0.75 }}>
                      Abstain: {active.activeVote.ballots.filter((b) => b.choice === "abstain").length}
                    </span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                    {active.activeVote.ballots.map((b) => (
                      <span
                        key={b.voterUid}
                        style={{
                          fontSize: 12,
                          padding: "4px 10px",
                          borderRadius: 999,
                          border: "1px solid var(--ow-border, #cbd5e1)",
                          background: "var(--ow-card-bg, transparent)",
                        }}
                      >
                        {b.voterName}: <strong>{b.choice.toUpperCase()}</strong>
                      </span>
                    ))}
                  </div>
                </section>
              ) : null}

              <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Clean Certified Text</h3>
                {[...active.cleanSections]
                  .sort((a, b) => a.order - b.order)
                  .map((sec) => (
                    <div key={sec.id} style={{ padding: 14, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)" }}>
                      <div style={{ fontWeight: 700, marginBottom: 6 }}>{sec.heading}</div>
                      <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, fontSize: 14 }}>{sec.body}</div>
                    </div>
                  ))}
              </section>

              <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Certified Public History</h3>
                {active.publicHistory.length === 0 ? (
                  <p style={{ fontSize: 13, opacity: 0.75 }}>No public milestones recorded yet.</p>
                ) : (
                  <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
                    {active.publicHistory.map((item) => (
                      <li key={`${item.versionNumber}-${item.timestamp}`} style={{ fontSize: 13 }}>
                        <strong>v{item.versionNumber}</strong> ({item.timestamp.slice(0, 10)}) ·{" "}
                        <span style={{ fontWeight: 600 }}>{item.stageName}</span> · {item.actorName} ({item.actorRole}):{" "}
                        {item.summary}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </article>
          )}
        </main>
      </div>
    </div>
  );
}
