import React, { useEffect, useMemo, useRef, useState } from "react";
import { A2uiSurface, type ReactCatalogComponent } from "@a2ui/react";
import {
  Catalog,
  MessageProcessor,
  type ActionPayload,
  type ProcessableMessage,
  type SurfaceModel,
} from "@a2ui/web_core";
import { openWorkflowCatalog, type OPEN_WORKFLOW_COMPONENTS } from "../a2ui/catalog";

export interface A2uiSurfaceViewProps {
  messages: ProcessableMessage[];
  onAction?: (action: ActionPayload) => void | Promise<void>;
  catalog?: Catalog<ReactCatalogComponent>;
  className?: string;
}

export function A2uiSurfaceView({ messages, onAction, catalog, className }: A2uiSurfaceViewProps) {
  const actionRef = useRef(onAction);
  actionRef.current = onAction;

  const activeCatalog = catalog ?? openWorkflowCatalog;

  const processor = useMemo(() => {
    return new MessageProcessor([activeCatalog as never], async (payload) => {
      if (actionRef.current) {
        await actionRef.current(payload);
      }
    });
  }, [activeCatalog]);

  const [surfaces, setSurfaces] = useState<Array<SurfaceModel<never>>>([]);

  useEffect(() => {
    const sync = () => {
      setSurfaces(Array.from(processor.model.surfacesMap.values()) as Array<SurfaceModel<never>>);
    };
    const subCreated = processor.onSurfaceCreated(sync);
    const subDeleted = processor.onSurfaceDeleted(sync);
    return () => {
      subCreated.unsubscribe();
      subDeleted.unsubscribe();
    };
  }, [processor]);

  useEffect(() => {
    for (const id of Array.from(processor.model.surfacesMap.keys())) {
      processor.processMessages([{ version: "1.0", deleteSurface: { surfaceId: id } }]);
    }
    if (messages.length > 0) {
      processor.processMessages(messages);
    }
    setSurfaces(Array.from(processor.model.surfacesMap.values()) as Array<SurfaceModel<never>>);
  }, [messages, processor]);

  useEffect(() => {
    return () => {
      processor.dispose();
    };
  }, [processor]);

  return (
    <div className={className} data-open-workflow-a2ui-root={String(OPEN_WORKFLOW_CATALOG_ID_HINT)}>
      {surfaces.map((surface) => (
        <A2uiSurface key={surface.id} surface={surface} />
      ))}
    </div>
  );
}

const OPEN_WORKFLOW_CATALOG_ID_HINT = "open-workflow-v1" as const;
export type OpenWorkflowComponentType = (typeof OPEN_WORKFLOW_COMPONENTS)[number];
