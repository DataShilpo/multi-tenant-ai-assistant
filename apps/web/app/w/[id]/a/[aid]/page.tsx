"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AssistantSettings, type Assistant } from "@/components/AssistantSettings";
import { Documents } from "@/components/Documents";
import { Playground } from "@/components/Playground";
import { ErrorNote, Shell } from "@/components/Shell";
import type { Usage } from "@/components/UsageCard";
import { api } from "@/lib/api";
import { friendlyError } from "@/lib/friendly";
import Link from "next/link";
import { useAuth } from "@/lib/auth";

/** On wide screens all three panes show at once; on narrow ones the tabs pick one. */
type Tab = "documents" | "chat" | "settings";

export default function AssistantPage() {
  const { id, aid } = useParams<{ id: string; aid: string }>();
  const { user } = useAuth();
  const [assistant, setAssistant] = useState<Assistant | null>(null);
  const [role, setRole] = useState<string>("member");
  const [workspaceName, setWorkspaceName] = useState("…");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [tab, setTab] = useState<Tab>("chat");
  const [focusDoc, setFocusDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    Promise.all([api<{ assistant: Assistant }>(`/workspaces/${id}/assistants/${aid}`), api<{ workspace: { name: string; role: string } }>(`/workspaces/${id}`)])
      .then(([a, w]) => {
        setAssistant(a.assistant);
        setRole(w.workspace.role);
        setWorkspaceName(w.workspace.name);
      })
      .catch((e) => setError(friendlyError(e)));
    // the usage meters are a convenience: the page works without them
    api<Usage>(`/workspaces/${id}/usage`).then(setUsage).catch(() => setUsage(null));
  }, [user, id, aid]);

  const canEdit = role === "owner" || role === "admin";
  const tabs: [Tab, string][] = [["documents", "Documents"], ["chat", "Conversation"], ["settings", "Assistant"]];

  return (
    <Shell bare crumbs={[{ href: `/w/${id}`, label: workspaceName }, { label: assistant?.name ?? "…" }]}>
      <h1 className="sr-only">{assistant?.name ?? "Assistant"}</h1>
      {error && (
        <div className="banner">
          <ErrorNote error={error} />
          <p className="small"><Link href="/">Go to your workspaces</Link></p>
        </div>
      )}
      {assistant && (
        <>
          <div className="seg" role="tablist" aria-label="Assistant sections">
            {tabs.map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
            ))}
          </div>
          <div className="workbench">
            <Documents workspaceId={id} assistantId={aid} canEdit={canEdit} focusId={focusDoc} active={tab === "documents"} />
            <Playground workspaceId={id} assistantId={aid} onFocusDoc={setFocusDoc} active={tab === "chat"} />
            <AssistantSettings workspaceId={id} assistant={assistant} canEdit={canEdit} onChange={setAssistant} usage={usage} active={tab === "settings"} />
          </div>
        </>
      )}
    </Shell>
  );
}
