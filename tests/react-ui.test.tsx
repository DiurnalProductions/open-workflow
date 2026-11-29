import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { OpenWorkflowStudio } from "../src/react/OpenWorkflowStudio";
import { PublicPortalView } from "../src/react/PublicPortalView";

describe("OpenWorkflow React UI", () => {
  it("renders OpenWorkflowStudio with A2UI controls and hides admin tabs for basic viewers", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "ui-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const { rerender } = render(
      <OpenWorkflowStudio
        workspace={seed}
        currentUserUid="admin-chief-clerk"
        engine={engine}
      />
    );

    expect(screen.getByTestId("a2ui-workflow-status")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Permissions & Users" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workflow Designer" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Permissions & Users" }));
    expect(screen.getByText("Permissions Matrix & Member Administration")).toBeInTheDocument();

    rerender(
      <OpenWorkflowStudio
        workspace={seed}
        currentUserUid="persona-staff-morgan"
        engine={engine}
      />
    );

    expect(screen.queryByRole("button", { name: "Permissions & Users" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workflow Designer" })).toBeNull();
    expect(screen.getByTestId("a2ui-guided-checklist")).toBeInTheDocument();
  });

  it("renders PublicPortalView showing only published clean bills and live votes", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    await engine.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "pub-ui-test",
        adminEmail: "kyle.szklenski@gmail.com",
      })
    );
    const portalData = await engine.getPublicPortalData("pub-ui-test");

    render(<PublicPortalView data={portalData} />);
    expect(screen.getByText("Public Legislative Registry")).toBeInTheDocument();
    expect(screen.getByText("Open Civic Records & Digital Modernization Act")).toBeInTheDocument();
    expect(screen.queryByText("Municipal Cyber Resilience Standards Act")).toBeNull();
  });
});
