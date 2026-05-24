import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Plus, Trash2 } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/notes")({
  head: () => ({
    meta: [
      { title: "Notes — Laboratory Chatbox" },
      { name: "description", content: "Private markdown notes." },
    ],
  }),
  component: NotesPage,
});

type Note = { id: string; title: string; body: string; updated_at: string };

function NotesPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  const load = async () => {
    const { data } = await supabase
      .from("notes")
      .select("id,title,body,updated_at")
      .order("updated_at", { ascending: false });
    setNotes((data ?? []) as Note[]);
  };

  useEffect(() => {
    load();
  }, []);

  const active = notes.find((n) => n.id === activeId) ?? null;

  const create = async () => {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    const { data } = await supabase
      .from("notes")
      .insert({ user_id: u.user.id, title: "Untitled", body: "" })
      .select("id,title,body,updated_at")
      .single();
    if (data) {
      setNotes((n) => [data as Note, ...n]);
      setActiveId(data.id);
    }
  };

  const update = async (patch: Partial<Pick<Note, "title" | "body">>) => {
    if (!active) return;
    const optimistic = { ...active, ...patch };
    setNotes((ns) => ns.map((n) => (n.id === active.id ? optimistic : n)));
    await supabase.from("notes").update(patch).eq("id", active.id);
  };

  const del = async (id: string) => {
    if (!confirm("Delete this note?")) return;
    await supabase.from("notes").delete().eq("id", id);
    setNotes((n) => n.filter((x) => x.id !== id));
    if (activeId === id) setActiveId(null);
  };

  if (active) {
    return (
      <AppLayout>
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-background/95 px-3 py-3 backdrop-blur">
          <button
            onClick={() => setActiveId(null)}
            className="h-10 rounded-2xl bg-secondary px-4 text-sm hover:bg-accent"
          >
            ← Back
          </button>
          <input
            value={active.title}
            onChange={(e) => update({ title: e.target.value })}
            className="h-10 flex-1 rounded-2xl bg-transparent px-3 text-base font-semibold outline-none focus:bg-input"
          />
          <button
            onClick={() => setPreview((p) => !p)}
            className="h-10 rounded-2xl bg-secondary px-3 text-sm hover:bg-accent"
          >
            {preview ? "Edit" : "Preview"}
          </button>
          <button
            onClick={() => del(active.id)}
            className="h-10 w-10 rounded-2xl bg-secondary hover:bg-destructive hover:text-destructive-foreground"
            aria-label="Delete"
          >
            <Trash2 className="mx-auto h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 px-3 py-3">
          {preview ? (
            <article className="prose prose-invert max-w-none rounded-2xl border border-border bg-card p-5 [&_a]:text-primary-glow [&_code]:rounded [&_code]:bg-accent [&_code]:px-1 [&_h1]:text-2xl [&_h2]:text-xl [&_h2]:mt-4 [&_h1]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{active.body || "*Nothing yet…*"}</ReactMarkdown>
            </article>
          ) : (
            <textarea
              value={active.body}
              onChange={(e) => update({ body: e.target.value })}
              placeholder="Markdown supported…"
              className="h-[70vh] w-full resize-none rounded-2xl border border-border bg-card p-5 font-mono text-sm outline-none focus:border-primary"
            />
          )}
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex items-center justify-between px-4 pt-6 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notes</h1>
          <p className="text-sm text-muted-foreground">Private to you, markdown supported.</p>
        </div>
        <button
          onClick={create}
          className="inline-flex h-11 items-center gap-2 rounded-2xl gradient-primary px-4 text-sm font-medium text-primary-foreground shadow-glow"
        >
          <Plus className="h-4 w-4" /> New
        </button>
      </div>

      <div className="space-y-2 px-4 pb-6">
        {notes.map((n) => (
          <button
            key={n.id}
            onClick={() => setActiveId(n.id)}
            className="block w-full rounded-2xl border border-border bg-card p-4 text-left transition hover:border-primary/50"
          >
            <div className="truncate font-medium">{n.title || "Untitled"}</div>
            <div className="mt-1 line-clamp-2 text-sm text-muted-foreground">
              {n.body || "Empty note"}
            </div>
            <div className="mt-2 text-xs text-muted-foreground">
              {new Date(n.updated_at).toLocaleString()}
            </div>
          </button>
        ))}
        {notes.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
            No notes yet. Tap <span className="text-foreground">New</span> to write one.
          </div>
        )}
      </div>
    </AppLayout>
  );
}
