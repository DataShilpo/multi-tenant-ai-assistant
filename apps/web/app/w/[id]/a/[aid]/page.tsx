"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AssistantSettings, type Assistant } from "@/components/AssistantSettings";
import { Documents } from "@/components/Documents";
import { Playground } from "@/components/Playground";
import { ErrorNote, Shell } from "@/components/Shell";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Tab = "documents" | "playground" | "settings";

export default function AssistantPage() {
  const { id, aid } = useParams<{ id: string; aid: string }>();
  const { user } = useAuth();
  const [assistant, setAssistant] = useState<Assistant | null>(null);
  const [role, setRole] = useState<string>("member");
  const [workspaceName, setWorkspaceName] = useState("…");
  const [tab, setTab] = useState<Tab>("documents");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    Promise.all([api<{ assistant: Assistant }>(`/workspaces/${id}/assistants/${aid}`), api<{ workspace: { name: string; role: string } }>(`/workspaces/${id}`)])
      .then(([a, w]) => {
        setAssistant(a.assistant);
        setRole(w.workspace.role);
        setWorkspaceName(w.workspace.name);
      })
      .catch((e) => setError(e.message));
  }, [user, id, aid]);

  const canEdit = role === "owner" || role === "admin";
  const tabs: [Tab, string][] = [["documents", "Documents"], ["playground", "Try it"], ["settings", "Settings & embed"]];

  return (
    <Shell crumbs={[{ href: `/w/${id}`, label: workspaceName }, { label: assistant?.name ?? "…" }]}>
      <h1>{assistant?.name ?? "Assistant"}</h1>
      <ErrorNote error={error} />
      {assistant && (
        <>
          <div className="tabs" role="tablist" aria-label="Assistant sections">
            {tabs.map(([key, label]) => (
              <button key={key} role="tab" id={`tab-${key}`} aria-selected={tab === key} aria-controls={`panel-${key}`} className="tab" onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="stack">
            {tab === "documents" && <Documents workspaceId={id} assistantId={aid} canEdit={canEdit} />}
            {tab === "playground" && <Playground workspaceId={id} assistantId={aid} />}
            {tab === "settings" && <AssistantSettings workspaceId={id} assistant={assistant} canEdit={canEdit} onChange={setAssistant} />}
          </div>
        </>
      )}
    </Shell>
  );
}
