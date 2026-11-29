import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { RemoteGenUIProvider } from "../a2ui/genui-provider";
import type {
  PublicPortalData,
  Tenant,
  TenantDomain,
  TenantWorkspaceState,
} from "../core/types";
import { OpenWorkflowStudio } from "../react/OpenWorkflowStudio";
import { PublicPortalView } from "../react/PublicPortalView";

interface ServerStatePayload {
  currentUserUid: string;
  availableTenants: Tenant[];
  workspace: TenantWorkspaceState;
}

function StandaloneApp() {
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/";
  const isPublic = pathname.startsWith("/public");
  const params =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const initialTenant = params?.get("tenant") || "";

  const [studioState, setStudioState] = useState<ServerStatePayload | null>(null);
  const [publicData, setPublicData] = useState<PublicPortalData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const genUIProvider = useMemo(() => new RemoteGenUIProvider("/api/genui"), []);

  const loadStudio = useCallback(async (tenantId?: string) => {
    try {
      const url = tenantId
        ? `/api/state?tenantId=${encodeURIComponent(tenantId)}`
        : "/api/state";
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) throw new Error(`Failed to load workspace (${resp.status})`);
      const data = (await resp.json()) as ServerStatePayload;
      setStudioState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace");
    }
  }, []);

  const loadPublic = useCallback(async () => {
    try {
      const url = initialTenant
        ? `/api/public?tenant=${encodeURIComponent(initialTenant)}`
        : "/api/public";
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) throw new Error(`Failed to load public portal (${resp.status})`);
      const data = (await resp.json()) as PublicPortalData;
      setPublicData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load public portal");
    }
  }, [initialTenant]);

  useEffect(() => {
    if (isPublic) {
      loadPublic();
    } else {
      loadStudio(initialTenant || undefined);
    }
  }, [isPublic, initialTenant, loadPublic, loadStudio]);

  const executeAction = async (
    actionName: string,
    payload: Record<string, unknown>
  ): Promise<TenantWorkspaceState> => {
    const resp = await fetch("/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionName, payload }),
    });
    const data = (await resp.json()) as ServerStatePayload & { error?: string };
    if (!resp.ok || !data.workspace) {
      throw new Error(data.error || "Action failed");
    }
    setStudioState(data);
    return data.workspace;
  };

  const handleCreateTenant = async (input: { name: string; domain: TenantDomain }) => {
    await executeAction("create_tenant", input);
  };

  if (error) {
    return <div style={{ padding: 24, color: "#b91c1c" }}>{error}</div>;
  }

  if (isPublic) {
    if (!publicData) return <div style={{ padding: 24 }}>Loading Public Portal...</div>;
    return <PublicPortalView data={publicData} studioHref="/" />;
  }

  if (!studioState) return <div style={{ padding: 24 }}>Loading Open Workflow...</div>;

  return (
    <OpenWorkflowStudio
      workspace={studioState.workspace}
      currentUserUid={studioState.currentUserUid}
      availableTenants={studioState.availableTenants}
      onExecuteAction={executeAction}
      onSelectTenant={(id) => loadStudio(id)}
      onCreateTenant={handleCreateTenant}
      genUIProvider={genUIProvider}
      publicPortalHref={`/public?tenant=${encodeURIComponent(studioState.workspace.tenant.id)}`}
      enablePersonaSimulator={true}
    />
  );
}

const rootEl = document.getElementById("open-workflow-root");
if (rootEl) {
  createRoot(rootEl).render(<StandaloneApp />);
}
