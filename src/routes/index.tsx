import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Plus, Trash2, QrCode, Copy, Check, Users, MessageSquare,
  Hash, Search, ChevronRight,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { supabase } from "@/integrations/supabase/client";
import { GROUP_EMOJIS } from "@/lib/emojis";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Laboratory Chatbox" },
      { name: "description", content: "Group chats, notes, and ideas for your lab." },
    ],
  }),
  component: Home,
});

type Group = {
  id: string;
  name: string;
  emoji: string;
  description: string | null;
  created_by: string;
};

type Profile = { id: string; nickname: string; last_seen_at: string };

// ── localStorage helpers ─────────────────────────────────────────────────────
function getHidden(userId: string): string[] {
  try { return JSON.parse(localStorage.getItem(`lc_hidden_${userId}`) ?? "[]"); }
  catch { return []; }
}
function addHidden(userId: string, groupId: string) {
  const h = getHidden(userId);
  if (!h.includes(groupId))
    localStorage.setItem(`lc_hidden_${userId}`, JSON.stringify([...h, groupId]));
}
// Visit tracking (written by chat page, read here for unread dots)
function getGroupLastVisit(groupId: string): number {
  try { return parseInt(localStorage.getItem(`lc_gvisit_${groupId}`) ?? "0", 10); }
  catch { return 0; }
}
function hasUnread(groupId: string): boolean {
  const last = getGroupLastVisit(groupId);
  if (!last) return false; // never visited — don't show dot yet
  // Show dot if not visited in the last 30 minutes
  return Date.now() - last > 30 * 60 * 1000;
}

// ── DM helpers ───────────────────────────────────────────────────────────────
export function dmKey(a: string, b: string) {
  const [u1, u2] = [a, b].sort();
  return `__dm__${u1}:${u2}`;
}
export function parseDmOther(description: string | null, me: string): string | null {
  if (!description?.startsWith("__dm__")) return null;
  const [u1, u2] = description.replace("__dm__", "").split(":");
  return u1 === me ? u2 : u1;
}

// ─────────────────────────────────────────────────────────────────────────────
function Home() {
  const router = useRouter();
  const [tab, setTab] = useState<"groups" | "dms">("groups");
  const [allGroups, setAllGroups] = useState<Group[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [hidden, setHidden] = useState<string[]>([]);
  const [openNew, setOpenNew] = useState(false);
  const [openNewDM, setOpenNewDM] = useState(false);
  const [qrGroup, setQrGroup] = useState<Group | null>(null);

  const load = async () => {
    const { data: u } = await supabase.auth.getUser();
    const uid = u.user?.id ?? null;
    setMe(uid);
    if (uid) setHidden(getHidden(uid));

    const { data } = await supabase
      .from("groups")
      .select("id,name,emoji,description,created_by")
      .order("created_at", { ascending: false });
    const list = (data ?? []) as Group[];
    setAllGroups(list);

    // Resolve DM profiles
    const dmOtherIds = list
      .filter((g) => g.description?.startsWith("__dm__") && uid)
      .map((g) => parseDmOther(g.description, uid!))
      .filter(Boolean) as string[];
    if (dmOtherIds.length) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id,nickname,last_seen_at")
        .in("id", dmOtherIds);
      const map: Record<string, Profile> = {};
      (profs ?? []).forEach((p: Profile) => (map[p.id] = p));
      setProfiles(map);
    }
  };

  useEffect(() => {
    load();
    // Refresh every 10 s so deleted groups/DMs disappear universally
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, []);

  function parseBanned(description: string | null): string[] {
    if (!description) return [];
    const m = description.match(/\n__banned__:([^\n]+)/);
    return m ? m[1].split(",").filter(Boolean) : [];
  }
  function stripBanned(description: string | null): string | null {
    if (!description) return null;
    const c = description.replace(/\n__banned__:[^\n]*/g, "").trim();
    return c || null;
  }

  const groups = allGroups.filter((g) => {
    if (g.description?.startsWith("__dm__")) return false;
    if (hidden.includes(g.id)) return false;
    // Hide groups where current user was kicked
    if (me && parseBanned(g.description).includes(me)) return false;
    return true;
  });
  const dms = allGroups.filter((g) => {
    if (!g.description?.startsWith("__dm__")) return false;
    if (hidden.includes(g.id)) return false;
    // Only show DMs where the current user is a participant
    if (me) {
      const uids = g.description.replace("__dm__", "").split(":");
      if (!uids.includes(me)) return false;
    }
    return true;
  });

  const hideConvo = (id: string) => {
    if (!me) return;
    addHidden(me, id);
    setHidden((h) => [...h, id]);
  };

  const deleteGroup = async (id: string) => {
    if (!confirm("Delete this group? All messages will be lost.")) return;
    await supabase.from("groups").delete().eq("id", id);
    load();
  };

  const isOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };

  return (
    <AppLayout>
      {/* Header */}
      <div className="px-4 pt-6 pb-3">
        <h1 className="text-2xl font-semibold tracking-tight">Laboratory Chatbox</h1>
        <p className="text-sm text-muted-foreground">Your chats &amp; messages</p>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 px-4 pb-3">
        <button
          onClick={() => setTab("groups")}
          className={`flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium transition ${
            tab === "groups"
              ? "gradient-primary text-primary-foreground shadow-glow"
              : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Hash className="h-4 w-4" /> Groups
        </button>
        <button
          onClick={() => setTab("dms")}
          className={`flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium transition ${
            tab === "dms"
              ? "gradient-primary text-primary-foreground shadow-glow"
              : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <MessageSquare className="h-4 w-4" /> Messages
          {dms.length > 0 && (
            <span className={`rounded-full px-1.5 py-0.5 text-xs ${tab === "dms" ? "bg-white/20" : "bg-primary/20 text-primary"}`}>
              {dms.length}
            </span>
          )}
        </button>
      </div>

      {/* Groups tab */}
      {tab === "groups" && (
        <>
          <div className="flex items-center justify-between px-4 pb-2">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              {groups.length} group{groups.length !== 1 ? "s" : ""}
            </span>
            <button
              onClick={() => setOpenNew(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-2xl gradient-primary px-3 text-xs font-medium text-primary-foreground shadow-glow"
            >
              <Plus className="h-3.5 w-3.5" /> New Group
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 px-4 pb-6 sm:grid-cols-2">
            {groups.map((g) => {
              const unread = hasUnread(g.id);
              return (
              <div
                key={g.id}
                className="group relative rounded-2xl border border-border bg-card p-4 transition hover:border-primary/50 hover:shadow-glow"
              >
                <Link to="/chat/$groupId" params={{ groupId: g.id }} className="block">
                  <div className="flex items-start gap-3">
                    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-2xl">
                      {g.emoji}
                      {unread && <span className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-card bg-primary" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{g.name}</div>
                      {g.description && !g.description.startsWith("__dm__") && stripBanned(g.description) && (
                        <div className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{stripBanned(g.description)}</div>
                      )}
                      <div className="mt-1 text-xs text-muted-foreground">Tap to join &amp; chat</div>
                    </div>
                  </div>
                </Link>
                <div className="absolute right-3 top-3 hidden gap-1 group-hover:flex">
                  <button
                    onClick={(e) => { e.preventDefault(); setQrGroup(g); }}
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-secondary text-muted-foreground transition hover:bg-accent"
                    title="Invite / QR"
                  >
                    <QrCode className="h-4 w-4" />
                  </button>
                  {me === g.created_by ? (
                    <button
                      onClick={(e) => { e.preventDefault(); deleteGroup(g.id); }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-secondary text-muted-foreground transition hover:bg-destructive hover:text-destructive-foreground"
                      title="Delete group"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      onClick={(e) => { e.preventDefault(); hideConvo(g.id); }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-secondary text-muted-foreground transition hover:bg-accent"
                      title="Hide from list"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              );
            })}
            {groups.length === 0 && (
              <div className="col-span-full rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
                No groups yet. Tap <span className="text-foreground font-medium">New Group</span> to create one.
              </div>
            )}
          </div>
        </>
      )}

      {/* DMs tab */}
      {tab === "dms" && (
        <>
          <div className="flex items-center justify-between px-4 pb-2">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              {dms.length} conversation{dms.length !== 1 ? "s" : ""}
            </span>
            <button
              onClick={() => setOpenNewDM(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-2xl gradient-primary px-3 text-xs font-medium text-primary-foreground shadow-glow"
            >
              <Plus className="h-3.5 w-3.5" /> New Message
            </button>
          </div>

          <div className="flex flex-col gap-2 px-4 pb-6">
            {dms.map((g) => {
              const otherId = me ? parseDmOther(g.description, me) : null;
              const other = otherId ? profiles[otherId] : null;
              const rawName = other?.nickname ?? "Unknown";
              // Parse profile JSON if present
              let name = rawName;
              let dmAvatar: string | null = null;
              try {
                const pd = JSON.parse(rawName);
                if (pd && typeof pd === "object") { name = pd.n ?? rawName; dmAvatar = pd.a ?? null; }
              } catch { /* plain string */ }
              const online = other ? isOnline(other.last_seen_at) : false;
              const initials = name.slice(0, 2).toUpperCase();
              const hue = (otherId ?? "").split("").reduce((a: number, c: string) => a + c.charCodeAt(0), 0) % 360;
              const unread = hasUnread(g.id);
              return (
                <div
                  key={g.id}
                  className="group relative flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 transition hover:border-primary/50 hover:shadow-glow"
                >
                  <Link
                    to="/chat/$groupId"
                    params={{ groupId: g.id }}
                    className="flex flex-1 items-center gap-3 min-w-0"
                  >
                    <div className="relative shrink-0">
                      {dmAvatar ? (
                        <img src={dmAvatar} alt="" className="h-12 w-12 rounded-full object-cover" />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-full font-semibold text-sm text-white" style={{ background: `hsl(${hue}, 65%, 45%)` }}>
                          {initials}
                        </div>
                      )}
                      <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card ${online ? "bg-green-500" : "bg-muted"}`} />
                      {unread && <span className="absolute -top-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card bg-primary" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{name}</div>
                      <div className="text-xs text-muted-foreground">
                        {online ? "Online" : "Offline"} · Tap to chat
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                  <button
                    onClick={() => hideConvo(g.id)}
                    className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground transition hover:bg-destructive hover:text-destructive-foreground group-hover:flex"
                    title="Delete conversation"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {dms.length === 0 && (
              <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
                No messages yet. Tap <span className="text-foreground font-medium">New Message</span> to start one.
              </div>
            )}
          </div>
        </>
      )}

      {openNew && (
        <NewGroupDialog
          onClose={() => setOpenNew(false)}
          onCreated={(id) => {
            setOpenNew(false);
            router.navigate({ to: "/chat/$groupId", params: { groupId: id } });
          }}
        />
      )}

      {openNewDM && me && (
        <NewDMDialog
          me={me}
          existingDMs={allGroups.filter((g) => g.description?.startsWith("__dm__"))}
          onClose={() => setOpenNewDM(false)}
          onOpened={(id) => {
            setOpenNewDM(false);
            router.navigate({ to: "/chat/$groupId", params: { groupId: id } });
          }}
        />
      )}

      {qrGroup && (
        <GroupInviteModal group={qrGroup} onClose={() => setQrGroup(null)} />
      )}
    </AppLayout>
  );
}

// ── New DM Dialog ─────────────────────────────────────────────────────────────
function NewDMDialog({
  me,
  existingDMs,
  onClose,
  onOpened,
}: {
  me: string;
  existingDMs: Group[];
  onClose: () => void;
  onOpened: (id: string) => void;
}) {
  const [users, setUsers] = useState<Profile[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      // Find people from shared groups
      const { data: myMemberships } = await supabase
        .from("group_members")
        .select("group_id")
        .eq("user_id", me);
      const gids = (myMemberships ?? []).map((m: { group_id: string }) => m.group_id);
      const allIds = new Set<string>();
      if (gids.length) {
        const { data: members } = await supabase
          .from("group_members")
          .select("user_id")
          .in("group_id", gids)
          .neq("user_id", me);
        (members ?? []).forEach((m: { user_id: string }) => allIds.add(m.user_id));
      }
      // Also fetch all profiles as fallback (lab is small)
      const { data: allProfiles } = await supabase
        .from("profiles")
        .select("id,nickname,last_seen_at")
        .neq("id", me)
        .limit(50);
      const map: Record<string, Profile> = {};
      (allProfiles ?? []).forEach((p: Profile) => (map[p.id] = p));
      allIds.forEach((id) => { /* already have them */ });
      setUsers(Object.values(map));
      setLoading(false);
    })();
  }, [me]);

  const startDM = async (otherId: string) => {
    setBusy(true);
    const key = dmKey(me, otherId);
    // Check for existing DM
    const existing = existingDMs.find((g) => g.description === key);
    if (existing) {
      onOpened(existing.id);
      return;
    }
    // Create new DM group
    const { data: g, error } = await supabase
      .from("groups")
      .insert({ name: "DM", emoji: "👤", description: key, created_by: me })
      .select("id")
      .single();
    if (error || !g) { setBusy(false); return alert(error?.message ?? "Failed"); }
    await supabase.from("group_members").insert([
      { group_id: g.id, user_id: me },
      { group_id: g.id, user_id: otherId },
    ]);
    onOpened(g.id);
  };

  const filtered = users.filter((u) =>
    u.nickname.toLowerCase().includes(search.toLowerCase())
  );

  const isOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl"
        style={{ maxHeight: "85vh", display: "flex", flexDirection: "column" }}
      >
        <h2 className="text-lg font-semibold mb-1">New Message</h2>
        <p className="text-sm text-muted-foreground mb-3">Pick someone to message directly.</p>

        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by nickname…"
            className="h-11 w-full rounded-2xl border border-border bg-input pl-9 pr-4 text-foreground outline-none focus:border-primary"
          />
        </div>

        <div className="flex-1 overflow-y-auto -mx-1 px-1">
          {loading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              No users found. Make sure you're both in a group first.
            </div>
          ) : (
            filtered.map((u) => {
              const online = isOnline(u.last_seen_at);
              return (
                <button
                  key={u.id}
                  onClick={() => startDM(u.id)}
                  disabled={busy}
                  className="flex w-full items-center gap-3 rounded-2xl p-3 text-left transition hover:bg-accent disabled:opacity-50"
                >
                  <div className="relative shrink-0">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent font-semibold text-sm">
                      {u.nickname.slice(0, 2).toUpperCase()}
                    </div>
                    <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${online ? "bg-green-500" : "bg-muted"}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{u.nickname}</div>
                    <div className="text-xs text-muted-foreground">{online ? "Online" : "Offline"}</div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              );
            })
          )}
        </div>

        <button
          onClick={onClose}
          className="mt-3 h-11 w-full rounded-2xl bg-secondary text-foreground transition hover:bg-accent"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ── Group Invite Modal ────────────────────────────────────────────────────────
function GroupInviteModal({ group, onClose }: { group: Group; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const inviteUrl = typeof window !== "undefined"
    ? `${window.location.origin}/chat/${group.id}`
    : "";
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(inviteUrl)}&bgcolor=ffffff&color=000000&margin=10`;

  const copyLink = async () => {
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl"
      >
        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent text-xl">{group.emoji}</div>
          <div>
            <h2 className="font-semibold">{group.name}</h2>
            <p className="text-xs text-muted-foreground">Invite people to join</p>
          </div>
        </div>
        <div className="flex justify-center mb-3">
          <img src={qrUrl} alt="QR code" className="h-44 w-44 rounded-2xl border border-border bg-white p-1" />
        </div>
        <p className="text-center text-xs text-muted-foreground mb-3">Scan QR code or share the link below</p>
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-input px-4 py-3 mb-4">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{inviteUrl}</span>
          <button onClick={copyLink} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary hover:bg-accent">
            {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
        <div className="flex gap-2">
          <button onClick={onClose} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground transition hover:bg-accent">Close</button>
          <button onClick={copyLink} className="h-11 flex-1 rounded-2xl gradient-primary text-primary-foreground shadow-glow transition hover:opacity-90 flex items-center justify-center gap-2">
            <Users className="h-4 w-4" />
            {copied ? "Copied!" : "Copy Link"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── New Group Dialog ──────────────────────────────────────────────────────────
function NewGroupDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [emoji, setEmoji] = useState("🧪");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) { setBusy(false); return; }
    const { data, error } = await supabase
      .from("groups")
      .insert({ name: name.trim(), emoji, description: desc.trim() || null, created_by: u.user.id })
      .select("id")
      .single();
    setBusy(false);
    if (error || !data) return alert(error?.message ?? "Failed to create group");
    await supabase.from("group_members").insert({ group_id: data.id, user_id: u.user.id });
    onCreated(data.id);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl"
      >
        <h2 className="text-lg font-semibold">New group</h2>
        <p className="mt-1 text-sm text-muted-foreground">Pick an emoji and give it a name.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {GROUP_EMOJIS.map((e) => (
            <button key={e} onClick={() => setEmoji(e)} className={`h-10 w-10 rounded-xl text-xl transition ${emoji === e ? "bg-primary text-primary-foreground shadow-glow" : "bg-secondary hover:bg-accent"}`}>{e}</button>
          ))}
        </div>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} placeholder="Group name" className="mt-4 h-12 w-full rounded-2xl border border-border bg-input px-4 text-foreground outline-none focus:border-primary" />
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description (optional)" rows={2} className="mt-3 w-full resize-none rounded-2xl border border-border bg-input px-4 py-3 text-foreground outline-none focus:border-primary" />
        <div className="mt-5 flex gap-2">
          <button onClick={onClose} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground transition hover:bg-accent">Cancel</button>
          <button onClick={create} disabled={busy || !name.trim()} className="h-11 flex-1 rounded-2xl gradient-primary text-primary-foreground shadow-glow transition disabled:opacity-50">{busy ? "Creating…" : "Create"}</button>
        </div>
      </div>
    </div>
  );
}
