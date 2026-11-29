import React, { useState } from "react";
import { createComponentImplementation, useA2uiSurface } from "@a2ui/react";
import { Catalog } from "@a2ui/web_core";
import {
  ButtonApi,
  CardApi,
  ClerkOverrideCardApi,
  ColumnApi,
  DecisionActionCardApi,
  ExportPanelCardApi,
  GuidedChecklistCardApi,
  MetricStripCardApi,
  OPEN_WORKFLOW_CATALOG_ID,
  RedlineComposerCardApi,
  RowApi,
  TextApi,
  VoteCastCardApi,
  WorkflowDiagnosticsCardApi,
  WorkflowDraftPreviewCardApi,
  WorkflowStatusCardApi,
  hasItemsFunction,
} from "./schemas";

const ColumnComponent = createComponentImplementation(ColumnApi, ({ props, buildChild }) => (
  <div className="ow-a2ui-col" style={{ display: "flex", flexDirection: "column", gap: `${props.gap ?? 12}px` }}>
    {(props.children ?? []).map((childId, idx) => (
      <React.Fragment key={`${String(childId)}-${idx}`}>{buildChild(String(childId))}</React.Fragment>
    ))}
  </div>
));

const RowComponent = createComponentImplementation(RowApi, ({ props, buildChild }) => (
  <div className="ow-a2ui-row" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${props.gap ?? 10}px` }}>
    {(props.children ?? []).map((childId, idx) => (
      <React.Fragment key={`${String(childId)}-${idx}`}>{buildChild(String(childId))}</React.Fragment>
    ))}
  </div>
));

const CardComponent = createComponentImplementation(CardApi, ({ props, buildChild }) => (
  <div className="ow-a2ui-card" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16, background: "var(--ow-card-bg, #ffffff)" }}>
    {props.title ? <div style={{ fontWeight: 700, marginBottom: 10, fontSize: 15 }}>{props.title}</div> : null}
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {(props.children ?? []).map((childId, idx) => (
        <React.Fragment key={`${String(childId)}-${idx}`}>{buildChild(String(childId))}</React.Fragment>
      ))}
    </div>
  </div>
));

const TextComponent = createComponentImplementation(TextApi, ({ props }) => {
  const variant = props.variant || "body";
  if (variant === "h1") return <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>{props.text}</h2>;
  if (variant === "h2") return <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{props.text}</h3>;
  if (variant === "h3") return <h4 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>{props.text}</h4>;
  if (variant === "badge") {
    return (
      <span style={{ display: "inline-block", fontSize: 12, fontWeight: 600, padding: "2px 10px", borderRadius: 999, background: "var(--ow-badge-bg, #e0f2fe)", color: "var(--ow-badge-fg, #0369a1)" }}>
        {props.text}
      </span>
    );
  }
  if (variant === "caption") return <p style={{ fontSize: 12, opacity: 0.78, margin: 0 }}>{props.text}</p>;
  return <p style={{ fontSize: 14, lineHeight: 1.5, margin: 0 }}>{props.text}</p>;
});

const ButtonComponent = createComponentImplementation(ButtonApi, ({ props }) => {
  const tone = props.tone || "primary";
  const bg =
    tone === "danger"
      ? "#b91c1c"
      : tone === "secondary"
        ? "#0f766e"
        : tone === "outline"
          ? "transparent"
          : "#0369a1";
  const fg = tone === "outline" ? "inherit" : "#ffffff";
  return (
    <button
      type="button"
      disabled={Boolean(props.disabled)}
      onClick={() => props.onPress?.()}
      style={{
        padding: "8px 14px",
        borderRadius: 8,
        border: tone === "outline" ? "1px solid var(--ow-border, #94a3b8)" : "none",
        background: bg,
        color: fg,
        fontWeight: 600,
        fontSize: 13,
        cursor: props.disabled ? "not-allowed" : "pointer",
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      {props.label}
    </button>
  );
});

const WorkflowStatusCardComponent = createComponentImplementation(WorkflowStatusCardApi, ({ props }) => (
  <div data-testid="a2ui-workflow-status" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16, background: "var(--ow-card-bg, #f8fafc)" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", opacity: 0.7 }}>
          {props.identifier} · v{props.versionNumber}
        </div>
        <div style={{ fontSize: 18, fontWeight: 800, marginTop: 2 }}>{props.title}</div>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, background: "#0369a1", color: "#fff" }}>
          {props.stageName}
        </span>
        <span style={{ padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600, background: props.published ? "#15803d" : "#64748b", color: "#fff" }}>
          {props.published ? "Published Clean" : "Internal Only"}
        </span>
      </div>
    </div>
    <p style={{ marginTop: 10, marginBottom: 12, fontSize: 13, opacity: 0.88 }}>{props.guidance}</p>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {(props.stagesSummary ?? []).map((stage) => (
        <span
          key={stage.id}
          style={{
            fontSize: 11,
            fontWeight: stage.active ? 700 : 500,
            padding: "4px 8px",
            borderRadius: 6,
            border: stage.active ? "2px solid #0284c7" : "1px solid var(--ow-border, #cbd5e1)",
            background: stage.active ? "#e0f2fe" : stage.completed ? "#dcfce7" : "transparent",
            color: stage.active ? "#0c4a6e" : stage.completed ? "#166534" : "inherit",
          }}
        >
          {stage.completed ? "✓ " : ""}
          {stage.name}
        </span>
      ))}
    </div>
  </div>
));

const MetricStripCardComponent = createComponentImplementation(MetricStripCardApi, ({ props }) => (
  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
    {(props.metrics ?? []).map((m, idx) => (
      <div key={`${m.label}-${idx}`} style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 10, padding: "10px 12px" }}>
        <div style={{ fontSize: 11, textTransform: "uppercase", opacity: 0.7, fontWeight: 600 }}>{m.label}</div>
        <div style={{ fontSize: 18, fontWeight: 800, marginTop: 2 }}>{m.value}</div>
      </div>
    ))}
  </div>
));

const DecisionActionCardComponent = createComponentImplementation(DecisionActionCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  const [note, setNote] = useState("");
  const [signAttestation, setSignAttestation] = useState(false);
  const [attestationText, setAttestationText] = useState("I certify under institutional record that this action is accurate and authorized.");

  const emit = (name: string, extra: Record<string, unknown>) => {
    surface?.dispatchAction(
      {
        event: {
          name,
          context: {
            documentId: props.documentId,
            note: note || `${name} recorded from A2UI control`,
            ...(name === "record_decision" && signAttestation && attestationText.trim()
              ? { attestationStatement: attestationText.trim() }
              : {}),
            ...extra,
          },
        },
      },
      "decision-action-card"
    );
    setNote("");
  };

  return (
    <div data-testid="a2ui-decision-card" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>Stage Gate Controls · {props.stageName}</div>
      <p style={{ fontSize: 13, opacity: 0.82, marginTop: 0, marginBottom: 10 }}>{props.helperText}</p>
      <input
        type="text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Decision rationale or routing note..."
        aria-label="Decision note"
        style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", marginBottom: 10, fontSize: 13, background: "transparent" }}
      />
      {props.canApprove || props.canReject ? (
        <div style={{ marginBottom: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={signAttestation}
              onChange={(e) => setSignAttestation(e.target.checked)}
            />
            Attach SHA-256 E-Signature Attestation
          </label>
          {signAttestation ? (
            <input
              type="text"
              value={attestationText}
              onChange={(e) => setAttestationText(e.target.value)}
              aria-label="Attestation statement"
              style={{ width: "100%", padding: "6px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 12, background: "transparent" }}
            />
          ) : null}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {props.canSubmit ? (
          <button
            type="button"
            onClick={() => emit("submit_document", {})}
            style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: "#0369a1", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            {props.submitLabel || "Submit & Advance"}
          </button>
        ) : null}
        {props.canApprove ? (
          <button
            type="button"
            onClick={() => emit("record_decision", { decision: "approved" })}
            style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: "#15803d", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            {props.approveLabel || "Approve & Auto-Route"}
          </button>
        ) : null}
        {props.canReject ? (
          <button
            type="button"
            onClick={() => emit("record_decision", { decision: "rejected" })}
            style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: "#b91c1c", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            {props.rejectLabel || "Disapprove & Return"}
          </button>
        ) : null}
      </div>
    </div>
  );
});

const RedlineComposerCardComponent = createComponentImplementation(RedlineComposerCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  const [sectionId, setSectionId] = useState(props.sections?.[0]?.id ?? "");
  const [proposedBody, setProposedBody] = useState(props.sections?.[0]?.body ?? "");
  const [rationale, setRationale] = useState("");

  const activeSection = props.sections?.find((s) => s.id === sectionId) ?? props.sections?.[0];

  return (
    <div data-testid="a2ui-redline-card" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontWeight: 700, fontSize: 14 }}>Counsel Redlines & Amendments</span>
        <span style={{ fontSize: 12, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: "#fef3c7", color: "#92400e" }}>
          {props.pendingCount} pending
        </span>
      </div>

      {(props.pendingAmendments ?? []).map((amd) => (
        <div key={amd.id} style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>{amd.authorName}</div>
          <div style={{ fontSize: 13, marginTop: 2 }}>{amd.rationale}</div>
          {props.canResolve ? (
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button
                type="button"
                onClick={() =>
                  surface?.dispatchAction(
                    { event: { name: "resolve_amendment", context: { documentId: props.documentId, amendmentId: amd.id, decision: "accepted" } } },
                    "redline-composer-card"
                  )
                }
                style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "#15803d", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
              >
                Accept Redline
              </button>
              <button
                type="button"
                onClick={() =>
                  surface?.dispatchAction(
                    { event: { name: "resolve_amendment", context: { documentId: props.documentId, amendmentId: amd.id, decision: "rejected" } } },
                    "redline-composer-card"
                  )
                }
                style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #b91c1c", background: "transparent", color: "#b91c1c", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
              >
                Reject
              </button>
            </div>
          ) : null}
        </div>
      ))}

      {props.canPropose && activeSection ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
          <select
            aria-label="Section to redline"
            value={activeSection.id}
            onChange={(e) => {
              const next = props.sections.find((s) => s.id === e.target.value);
              setSectionId(e.target.value);
              if (next) setProposedBody(next.body);
            }}
            style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
          >
            {props.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.heading}
              </option>
            ))}
          </select>
          <textarea
            aria-label="Proposed redline text"
            rows={3}
            value={proposedBody}
            onChange={(e) => setProposedBody(e.target.value)}
            style={{ padding: 8, borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
          />
          <input
            type="text"
            aria-label="Legal rationale"
            placeholder="Legal or policy rationale..."
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
          />
          <button
            type="button"
            onClick={() => {
              surface?.dispatchAction(
                {
                  event: {
                    name: "propose_amendment",
                    context: {
                      documentId: props.documentId,
                      sectionId: activeSection.id,
                      proposedBody,
                      rationale: rationale || "Counsel refinement",
                    },
                  },
                },
                "redline-composer-card"
              );
              setRationale("");
            }}
            style={{ alignSelf: "flex-start", padding: "7px 12px", borderRadius: 8, border: "none", background: "#7c3aed", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
          >
            Propose Counsel Redline
          </button>
        </div>
      ) : null}
    </div>
  );
});

const VoteCastCardComponent = createComponentImplementation(VoteCastCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  const cast = (choice: "yea" | "nay" | "abstain") => {
    surface?.dispatchAction(
      {
        event: {
          name: "cast_vote",
          context: {
            documentId: props.documentId,
            voteSessionId: props.voteSessionId,
            choice,
          },
        },
      },
      "vote-cast-card"
    );
  };

  return (
    <div data-testid="a2ui-vote-card" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>Live Roll-Call Vote</div>
      <div style={{ fontSize: 13, marginTop: 4, marginBottom: 10 }}>{props.question}</div>
      <div style={{ display: "flex", gap: 12, fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
        <span style={{ color: "#15803d" }}>Yea: {props.yeaCount}</span>
        <span style={{ color: "#b91c1c" }}>Nay: {props.nayCount}</span>
        <span style={{ color: "#64748b" }}>Abstain: {props.abstainCount}</span>
        <span style={{ opacity: 0.7 }}>Quorum {props.quorumPercent}% of {props.eligibleVoterCount}</span>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {props.canVote ? (
          <>
            <button type="button" onClick={() => cast("yea")} style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: "#15803d", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
              Vote Yea
            </button>
            <button type="button" onClick={() => cast("nay")} style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: "#b91c1c", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
              Vote Nay
            </button>
            <button type="button" onClick={() => cast("abstain")} style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid var(--ow-border, #94a3b8)", background: "transparent", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
              Abstain
            </button>
          </>
        ) : null}
        {props.canCloseVote ? (
          <button
            type="button"
            onClick={() =>
              surface?.dispatchAction(
                { event: { name: "close_vote", context: { documentId: props.documentId, voteSessionId: props.voteSessionId } } },
                "vote-cast-card"
              )
            }
            style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: "#0369a1", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            Tally & Close Vote
          </button>
        ) : null}
      </div>
    </div>
  );
});

const ClerkOverrideCardComponent = createComponentImplementation(ClerkOverrideCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  const [targetStageId, setTargetStageId] = useState(props.currentStageId);
  const [reason, setReason] = useState("");

  return (
    <div data-testid="a2ui-clerk-override" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Clerk Direct Manipulation & Public Release</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select
          aria-label="Target workflow stage"
          value={targetStageId}
          onChange={(e) => setTargetStageId(e.target.value)}
          style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
        >
          {(props.stages ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Clerk override reason"
          placeholder="Clerk journal note..."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          style={{ flex: "1 1 180px", padding: "7px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #cbd5e1)", fontSize: 13, background: "transparent" }}
        />
        <button
          type="button"
          onClick={() => {
            surface?.dispatchAction(
              { event: { name: "clerk_override", context: { documentId: props.documentId, targetStageId, reason: reason || "Clerk administrative routing" } } },
              "clerk-override-card"
            );
            setReason("");
          }}
          style={{ padding: "7px 12px", borderRadius: 8, border: "none", background: "#0f766e", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
        >
          Jump Stage
        </button>
        <button
          type="button"
          onClick={() =>
            surface?.dispatchAction(
              {
                event: {
                  name: "publish_clean",
                  context: { documentId: props.documentId },
                },
              },
              "clerk-override-card"
            )
          }
          style={{ padding: "7px 12px", borderRadius: 8, border: "none", background: "#0369a1", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
        >
          {props.published ? "Republish Clean Snapshot" : "Publish Clean Bill"}
        </button>
      </div>
    </div>
  );
});

const GuidedChecklistCardComponent = createComponentImplementation(GuidedChecklistCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  return (
    <div data-testid="a2ui-guided-checklist" style={{ border: "1px solid var(--ow-border, #cbd5e1)", borderRadius: 12, padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>{props.title}</div>
      <div style={{ fontSize: 12, opacity: 0.78, marginBottom: 10 }}>{props.subtitle}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {(props.items ?? []).map((item) => (
          <div key={item.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
            <span>
              {item.done ? "✓ " : "○ "}
              {item.label}
            </span>
            {item.actionName ? (
              <button
                type="button"
                onClick={() =>
                  surface?.dispatchAction(
                    { event: { name: item.actionName!, context: item.actionContext ?? {} } },
                    "guided-checklist-card"
                  )
                }
                style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #0369a1", background: "transparent", color: "#0369a1", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
              >
                Run
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
});

const ExportPanelCardComponent = createComponentImplementation(ExportPanelCardApi, ({ props }) => {
  const surface = useA2uiSurface();
  const trigger = (format: string, mode: "clean" | "redlined") => {
    surface?.dispatchAction(
      { event: { name: "export_document", context: { documentId: props.documentId, format, mode } } },
      "export-panel-card"
    );
  };

  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>Quick Export:</span>
      {(["pdf", "docx", "md", "txt"] as const).map((fmt) => (
        <button
          key={fmt}
          type="button"
          onClick={() => trigger(fmt, "clean")}
          style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
        >
          {fmt.toUpperCase()} (Clean)
        </button>
      ))}
      {props.allowRedlined ? (
        <button
          type="button"
          onClick={() => trigger("docx", "redlined")}
          style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #b91c1c", background: "transparent", color: "#b91c1c", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
        >
          DOCX (Redlined)
        </button>
      ) : null}
    </div>
  );
});

const WorkflowDiagnosticsCardComponent = createComponentImplementation(
  WorkflowDiagnosticsCardApi,
  ({ props }) => {
    const surface = useA2uiSurface();
    const blockers = props.blockers ?? [];
    const branches = props.activeBranches ?? [];

    return (
      <div
        data-testid="a2ui-workflow-diagnostics"
        style={{
          border: "1px solid var(--ow-border, #cbd5e1)",
          borderRadius: 12,
          padding: 14,
          background: "var(--ow-card-bg, #f8fafc)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 14 }}>Why Is This Here? · Live Diagnostics</strong>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 999,
                background:
                  props.slaStatus === "overdue"
                    ? "#fee2e2"
                    : props.slaStatus === "layover_active"
                      ? "#fef3c7"
                      : "#e0f2fe",
                color:
                  props.slaStatus === "overdue"
                    ? "#991b1b"
                    : props.slaStatus === "layover_active"
                      ? "#92400e"
                      : "#0369a1",
              }}
            >
              SLA: {props.slaStatus}
            </span>
            {props.canEvaluateSla ? (
              <button
                type="button"
                onClick={() =>
                  surface?.dispatchAction(
                    {
                      event: {
                        name: "evaluate_sla",
                        context: { documentId: props.documentId },
                      },
                    },
                    "workflow_diagnostics_card"
                  )
                }
                style={{
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--ow-border, #cbd5e1)",
                  background: "transparent",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Check SLA Clock
              </button>
            ) : null}
          </div>
        </div>

        <div style={{ fontSize: 13 }}>{props.summary}</div>

        {branches.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 700 }}>Parallel Referral Branches</div>
            {branches.map((br) => (
              <div
                key={br.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--ow-border, #e2e8f0)",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ fontSize: 12 }}>
                  <strong>{br.name}</strong> · {br.approvalsCount}/{br.requiredApprovals} approvals{" "}
                  ({br.completed ? "Complete" : "Pending"})
                </div>
                {!br.completed && br.canAct ? (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() =>
                        surface?.dispatchAction(
                          {
                            event: {
                              name: "record_decision",
                              context: {
                                documentId: props.documentId,
                                decision: "approved",
                                branchStageId: br.id,
                                note: `Approved parallel branch ${br.name}`,
                              },
                            },
                          },
                          "workflow_diagnostics_card"
                        )
                      }
                      style={{
                        padding: "4px 9px",
                        borderRadius: 6,
                        border: "none",
                        background: "#15803d",
                        color: "#fff",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Approve Branch
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        surface?.dispatchAction(
                          {
                            event: {
                              name: "record_decision",
                              context: {
                                documentId: props.documentId,
                                decision: "rejected",
                                branchStageId: br.id,
                                note: `Disapproved parallel branch ${br.name}`,
                              },
                            },
                          },
                          "workflow_diagnostics_card"
                        )
                      }
                      style={{
                        padding: "4px 9px",
                        borderRadius: 6,
                        border: "none",
                        background: "#b91c1c",
                        color: "#fff",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Disapprove Branch
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {blockers.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {blockers.map((b, idx) => (
              <div key={`${b.code}-${idx}`} style={{ fontSize: 12, opacity: 0.85 }}>
                • <strong>{b.stageName}</strong>: {b.message}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
);

const WorkflowDraftPreviewCardComponent = createComponentImplementation(
  WorkflowDraftPreviewCardApi,
  ({ props }) => {
    const surface = useA2uiSurface();
    return (
      <div
        data-testid="a2ui-workflow-draft-preview"
        style={{
          border: "1px solid #0284c7",
          borderRadius: 12,
          padding: 14,
          background: "var(--ow-card-bg, #f8fafc)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ fontWeight: 800, fontSize: 15 }}>{props.workflowName}</div>
        <div style={{ fontSize: 12, opacity: 0.82 }}>{props.description}</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(props.stageNames ?? []).map((name, idx) => (
            <span
              key={`${name}-${idx}`}
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: "3px 8px",
                borderRadius: 999,
                background: "#e0f2fe",
                color: "#0369a1",
              }}
            >
              {idx + 1}. {name}
            </span>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12 }}>
          {(props.explanation ?? []).map((line, idx) => (
            <div key={idx}>• {line}</div>
          ))}
        </div>
        {props.canInstall ? (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() =>
                surface?.dispatchAction(
                  {
                    event: {
                      name: "preview_generated_workflow",
                      context: {
                        workflowJson: props.workflowJson,
                        explanation: props.explanation,
                      },
                    },
                  },
                  "workflow_draft_preview"
                )
              }
              style={{
                padding: "7px 12px",
                borderRadius: 8,
                border: "1px solid #0369a1",
                background: "transparent",
                color: "#0369a1",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Edit Visually in Designer
            </button>
            {props.documentId ? (
              <button
                type="button"
                onClick={() =>
                  surface?.dispatchAction(
                    {
                      event: {
                        name: "install_and_assign_workflow",
                        context: {
                          workflowJson: props.workflowJson,
                          documentId: props.documentId,
                        },
                      },
                    },
                    "workflow_draft_preview"
                  )
                }
                style={{
                  padding: "7px 14px",
                  borderRadius: 8,
                  border: "none",
                  background: "#15803d",
                  color: "#ffffff",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Install &amp; Assign to {props.documentIdentifier || "Active Doc"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                surface?.dispatchAction(
                  {
                    event: {
                      name: "install_generated_workflow",
                      context: {
                        workflowJson: props.workflowJson,
                      },
                    },
                  },
                  "workflow_draft_preview"
                )
              }
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: "none",
                background: "#0369a1",
                color: "#ffffff",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Install Workflow ({props.stageCount} stages, {props.transitionCount} routes)
            </button>
          </div>
        ) : null}
      </div>
    );
  }
);

export const OPEN_WORKFLOW_COMPONENTS = [
  ColumnComponent,
  RowComponent,
  CardComponent,
  TextComponent,
  ButtonComponent,
  WorkflowStatusCardComponent,
  MetricStripCardComponent,
  DecisionActionCardComponent,
  RedlineComposerCardComponent,
  VoteCastCardComponent,
  ClerkOverrideCardComponent,
  GuidedChecklistCardComponent,
  ExportPanelCardComponent,
  WorkflowDiagnosticsCardComponent,
  WorkflowDraftPreviewCardComponent,
];

export const openWorkflowCatalog = new Catalog(
  OPEN_WORKFLOW_CATALOG_ID,
  "1.0",
  OPEN_WORKFLOW_COMPONENTS,
  [hasItemsFunction]
);
export { OPEN_WORKFLOW_CATALOG_ID };
