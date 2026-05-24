import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  ArrowLeft, Mic, Paperclip, Send, Smile, Users, X,
  Image as ImageIcon, Reply, Trash2, QrCode,
  UserPlus, ChevronDown, Copy, Check, MessageSquare,
  Search, Pencil, UserX, AlertCircle, WifiOff,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { supabase } from "@/integrations/supabase/client";
import { REACTION_EMOJIS, GROUP_EMOJIS } from "@/lib/emojis";

// ── helpers ──────────────────────────────────────────────────────────────────
function parseDmOther(description: string | null, me: string): string | null {
  if (!description?.startsWith("__dm__")) return null;
  const rest = description.replace("__dm__", "");
  const [u1, u2] = rest.split(":");
  if (!u1 || !u2) return null;
  return u1 === me ? (u2 || null) : (u1 || null);
}
function parseBanned(description: string | null): string[] {
  if (!description) return [];
  const m = description.match(/\n__banned__:([^\n]+)/);
  return m ? m[1].split(",").filter(Boolean) : [];
}
function addBanned(description: string | null, uid: string): string {
  const list = parseBanned(description);
  if (!list.includes(uid)) list.push(uid);
  const clean = (description ?? "").replace(/\n__banned__:[^\n]*/g, "").trim();
  return clean + "\n__banned__:" + list.join(",");
}
function stripBanned(description: string | null): string | null {
  if (!description) return null;
  const clean = description.replace(/\n__banned__:[^\n]*/g, "").trim();
  return clean || null;
}
function getHidden(userId: string): string[] {
  try { return JSON.parse(localStorage.getItem(`lc_hidden_${userId}`) ?? "[]"); }
  catch { return []; }
}
function addHiddenLS(userId: string, groupId: string) {
  const h = getHidden(userId);
  if (!h.includes(groupId))
    localStorage.setItem(`lc_hidden_${userId}`, JSON.stringify([...h, groupId]));
}
function getDeletedMsgs(groupId: string, userId: string): string[] {
  try { return JSON.parse(localStorage.getItem(`lc_del_${groupId}_${userId}`) ?? "[]"); }
  catch { return []; }
}
function addDeletedMsg(groupId: string, userId: string, msgId: string) {
  const list = getDeletedMsgs(groupId, userId);
  if (!list.includes(msgId))
    localStorage.setItem(`lc_del_${groupId}_${userId}`, JSON.stringify([...list, msgId]));
}

// ── profile helpers ───────────────────────────────────────────────────────────
type UserProfileData = { name: string; bio: string | null; avatar: string | null };
function parseProfile(nickname: string): UserProfileData {
  try {
    const p = JSON.parse(nickname);
    if (typeof p === "object" && p !== null && typeof p.n === "string") {
      return { name: p.n, bio: p.b || null, avatar: p.a || null };
    }
  } catch {}
  return { name: nickname, bio: null, avatar: null };
}
function encodeProfile(name: string, bio: string, avatar: string): string {
  const obj: Record<string, string> = { n: name.trim() };
  if (bio.trim()) obj.b = bio.trim();
  if (avatar) obj.a = avatar;
  return Object.keys(obj).length > 1 ? JSON.stringify(obj) : name.trim();
}

// ── per-group local nicknames ─────────────────────────────────────────────────
function getGroupNick(groupId: string, userId: string): string | null {
  return localStorage.getItem(`lc_gnick_${groupId}_${userId}`);
}
function setGroupNickLS(groupId: string, userId: string, nick: string) {
  if (nick.trim()) localStorage.setItem(`lc_gnick_${groupId}_${userId}`, nick.trim());
  else localStorage.removeItem(`lc_gnick_${groupId}_${userId}`);
}

// ── visit tracking ────────────────────────────────────────────────────────────
export function markGroupVisit(groupId: string) {
  localStorage.setItem(`lc_visit_${groupId}`, Date.now().toString());
}
export function getGroupLastVisit(groupId: string): number {
  return parseInt(localStorage.getItem(`lc_visit_${groupId}`) || "0", 10);
}

async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (file.size < 200_000) return file; // < 200 KB — skip
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const MAX = 1200;
      const scale = Math.min(1, MAX / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => {
        if (!blob) { resolve(file); return; }
        const out = new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
        resolve(out.size < file.size ? out : file);
      }, "image/jpeg", 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

// ── types ─────────────────────────────────────────────────────────────────────
type Message = {
  id: string;
  user_id: string;
  content: string | null;
  reply_to: string | null;
  attachment_url: string | null;
  attachment_type: "image" | "file" | "voice" | null;
  created_at: string;
};
type Profile = { id: string; nickname: string; last_seen_at: string };
type Reaction = { id: string; message_id: string; user_id: string; emoji: string };
type GroupInfo = { name: string; emoji: string; description: string | null; created_by: string };

// ─────────────────────────────────────────────────────────────────────────────
export const Route = createFileRoute("/chat/$groupId")({
  head: () => ({
    meta: [
      { title: "Chat — Laboratory Chatbox" },
      { name: "description", content: "Live group chat." },
    ],
  }),
  component: ChatPage,
});

function ChatPage() {
  const { groupId } = Route.useParams();
  const nav = useNavigate();
  const [me, setMe] = useState<string | null>(null);
  const [group, setGroup] = useState<GroupInfo | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [text, setText] = useState("");
  const [showMembers, setShowMembers] = useState(false);
  const [showDeleteSheet, setShowDeleteSheet] = useState(false);
  const [showDeleteMsgSheet, setShowDeleteMsgSheet] = useState<Message | null>(null);
  const [showGroupEdit, setShowGroupEdit] = useState(false);
  const [showProfile, setShowProfile] = useState<Profile | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [reactingTo, setReactingTo] = useState<string | null>(null);
  const [showReactors, setShowReactors] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [newMsgCount, setNewMsgCount] = useState(0);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [rateLimited, setRateLimited] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [deletedForMe, setDeletedForMe] = useState<Set<string>>(new Set());
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [localNicks, setLocalNicks] = useState<Record<string, string>>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const meRef = useRef<string | null>(null);
  const rateMsgsRef = useRef<number[]>([]);

  // ── online/offline ──────────────────────────────────────────────────────
  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    setIsOnline(navigator.onLine);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  // ── messages ────────────────────────────────────────────────────────────
  const loadMessages = useCallback(async () => {
    const { data } = await supabase
      .from("messages")
      .select("id,user_id,content,reply_to,attachment_url,attachment_type,created_at")
      .eq("group_id", groupId)
      .order("created_at", { ascending: false })
      .limit(50);
    const list = ((data ?? []) as Message[]).reverse();
    setMessages((prev) => {
      // Deduplicate: merge prev + fetched by ID, DB is authoritative
      const map = new Map<string, Message>();
      prev.forEach((m) => map.set(m.id, m));
      list.forEach((m) => map.set(m.id, m));
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
      const incoming = merged.length - prevMsgCountRef.current;
      if (incoming > 0 && prevMsgCountRef.current > 0 && !isAtBottomRef.current) {
        setNewMsgCount((c) => c + incoming);
      }
      prevMsgCountRef.current = merged.length;
      return merged;
    });
    setHasMore(list.length === 50);
    if (list.length) {
      const ids = list.map((m) => m.id);
      const { data: r } = await supabase
        .from("reactions")
        .select("id,message_id,user_id,emoji")
        .in("message_id", ids);
      setReactions((r ?? []) as Reaction[]);
    } else {
      setReactions([]);
    }
  }, [groupId]);

  // ── profiles / typing ───────────────────────────────────────────────────
  const pollProfiles = useCallback(async () => {
    const { data: members } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId);
    const ids = (members ?? []).map((m: { user_id: string }) => m.user_id);
    if (!ids.length) return;
    const { data: profs } = await supabase
      .from("profiles")
      .select("id,nickname,last_seen_at")
      .in("id", ids);
    const map: Record<string, Profile> = {};
    (profs ?? []).forEach((p: Profile) => (map[p.id] = p));
    setProfiles(map);
    const now = Date.now();
    const typing = (profs ?? [])
      .filter((p: Profile) => p.id !== meRef.current && new Date(p.last_seen_at).getTime() > now + 5000)
      .map((p: Profile) => p.nickname);
    setTypingUsers(typing);
  }, [groupId]);

  // ── group existence check (universal delete) ────────────────────────────
  const checkGroupExists = useCallback(async () => {
    const { data } = await supabase
      .from("groups")
      .select("id,name,emoji,description,created_by")
      .eq("id", groupId)
      .maybeSingle();
    if (!data) {
      nav({ to: "/" });
      return;
    }
    setGroup(data as GroupInfo);
    // Check if kicked
    if (meRef.current) {
      const banned = parseBanned((data as GroupInfo).description);
      if (banned.includes(meRef.current)) {
        nav({ to: "/" });
      }
    }
  }, [groupId, nav]);

  // ── init ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      const uid = u.user?.id ?? null;
      setMe(uid);
      meRef.current = uid;
      await checkGroupExists();
      if (uid) {
        // Load deleted-for-me messages
        setDeletedForMe(new Set(getDeletedMsgs(groupId, uid)));
        // Auto-join (for groups with invite link); DM members are added at DM creation
        await supabase
          .from("group_members")
          .upsert({ group_id: groupId, user_id: uid }, { onConflict: "group_id,user_id" });
      }
      await loadMessages();
      await pollProfiles();
      // Track visit for unread indicators on home page
      markGroupVisit(groupId);
      // Load local group nicknames
      setLocalNicks((prev) => {
        const copy = { ...prev };
        // will be populated on demand via nickOf
        return copy;
      });
    })();
  }, [groupId, loadMessages, pollProfiles, checkGroupExists]);

  useEffect(() => { const id = setInterval(loadMessages, 5000); return () => clearInterval(id); }, [loadMessages]);
  useEffect(() => { const id = setInterval(pollProfiles, 3000); return () => clearInterval(id); }, [pollProfiles]);
  useEffect(() => { const id = setInterval(checkGroupExists, 15000); return () => clearInterval(id); }, [checkGroupExists]);

  useEffect(() => { if (isAtBottomRef.current) scrollToBottom(); }, [messages.length]);

  // Fetch profiles for any new sender IDs
  useEffect(() => {
    const missing = messages.map((m) => m.user_id).filter((id) => !profiles[id]);
    if (!missing.length) return;
    supabase.from("profiles").select("id,nickname,last_seen_at").in("id", [...new Set(missing)]).then(({ data }) => {
      if (!data) return;
      setProfiles((p) => {
        const copy = { ...p };
        (data as Profile[]).forEach((row) => (copy[row.id] = row));
        return copy;
      });
    });
  }, [messages]);

  // DM privacy guard
  useEffect(() => {
    if (!group?.description?.startsWith("__dm__") || !me) return;
    const other = parseDmOther(group.description, me);
    const uids = group.description.replace("__dm__", "").split(":");
    if (!uids.includes(me)) nav({ to: "/" });
    // Load other user's profile if not loaded
    if (other && !profiles[other]) {
      supabase.from("profiles").select("id,nickname,last_seen_at").eq("id", other).maybeSingle().then(({ data }) => {
        if (data) setProfiles((p) => ({ ...p, [other]: data as Profile }));
      });
    }
  }, [group, me]);

  // ── scroll ────────────────────────────────────────────────────────────────
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) { el.scrollTop = el.scrollHeight; setNewMsgCount(0); setIsAtBottom(true); isAtBottomRef.current = true; }
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setIsAtBottom(atBottom);
    isAtBottomRef.current = atBottom;
    if (atBottom) setNewMsgCount(0);
  };

  // ── send ──────────────────────────────────────────────────────────────────
  const send = async (overrides?: Partial<Message>) => {
    if (!me) return;
    // Rate limit: max 5 messages per 10 seconds
    const now = Date.now();
    rateMsgsRef.current = rateMsgsRef.current.filter((t) => now - t < 10000);
    if (rateMsgsRef.current.length >= 5) {
      setRateLimited(true);
      setTimeout(() => setRateLimited(false), 3000);
      return;
    }
    rateMsgsRef.current.push(now);
    const body = {
      group_id: groupId,
      user_id: me,
      content: text.trim() || null,
      reply_to: replyTo?.id ?? null,
      ...overrides,
    };
    if (!body.content && !(overrides?.attachment_url)) return;
    setText("");
    setReplyTo(null);
    clearTypingSignal();
    const { data, error } = await supabase
      .from("messages")
      .insert(body)
      .select("id,user_id,content,reply_to,attachment_url,attachment_type,created_at")
      .single();
    if (error) { alert("Failed to send message: " + error.message); return; }
    if (data) {
      setMessages((prev) => {
        if (prev.find((m) => m.id === (data as Message).id)) return prev;
        const next = [...prev, data as Message];
        prevMsgCountRef.current = next.length;
        return next;
      });
      setTimeout(scrollToBottom, 50);
    }
  };

  // ── upload ────────────────────────────────────────────────────────────────
  const upload = async (file: File, type: "image" | "file" | "voice") => {
    if (!me) return;
    setUploadError(null);
    try {
      const toUpload = type === "image" ? await compressImage(file) : file;
      const ext = toUpload.name.split(".").pop() || "bin";
      const path = `${me}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage
        .from("chat-uploads")
        .upload(path, toUpload, { contentType: toUpload.type || undefined });
      if (error) throw error;
      const { data } = supabase.storage.from("chat-uploads").getPublicUrl(path);
      await send({ attachment_url: data.publicUrl, attachment_type: type, content: null });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setUploadError(msg);
      setTimeout(() => setUploadError(null), 5000);
    }
  };

  // ── reactions ─────────────────────────────────────────────────────────────
  const toggleReaction = async (message_id: string, emoji: string) => {
    if (!me) return;
    const myReactions = reactions.filter((r) => r.message_id === message_id && r.user_id === me);
    const sameEmoji = myReactions.find((r) => r.emoji === emoji);
    if (sameEmoji) {
      await supabase.from("reactions").delete().eq("id", sameEmoji.id);
      setReactions((r) => r.filter((x) => x.id !== sameEmoji.id));
    } else {
      for (const old of myReactions) await supabase.from("reactions").delete().eq("id", old.id);
      setReactions((r) => r.filter((x) => !myReactions.find((o) => o.id === x.id)));
      const { data } = await supabase.from("reactions").insert({ message_id, user_id: me, emoji }).select().single();
      if (data) setReactions((r) => [...r, data as Reaction]);
    }
    setReactingTo(null);
  };

  // ── delete message ────────────────────────────────────────────────────────
  const deleteForEveryone = async (msg: Message) => {
    await supabase.from("messages").delete().eq("id", msg.id).eq("user_id", me!);
    setMessages((prev) => prev.filter((m) => m.id !== msg.id));
    setShowDeleteMsgSheet(null);
    setReactingTo(null);
  };
  const deleteForMe = (msg: Message) => {
    if (!me) return;
    addDeletedMsg(groupId, me, msg.id);
    setDeletedForMe((prev) => { const s = new Set(prev); s.add(msg.id); return s; });
    setShowDeleteMsgSheet(null);
    setReactingTo(null);
  };

  // ── kick member ───────────────────────────────────────────────────────────
  const kickMember = async (userId: string) => {
    if (!me || me !== group?.created_by) return;
    if (!confirm(`Kick this member from the group?`)) return;
    const newDesc = addBanned(group.description, userId);
    const { error } = await supabase.from("groups").update({ description: newDesc }).eq("id", groupId);
    if (error) { alert("Failed to kick: " + error.message); return; }
    setGroup((g) => g ? { ...g, description: newDesc } : g);
    await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", userId);
    setProfiles((p) => { const c = { ...p }; delete c[userId]; return c; });
  };

  // ── load older messages ───────────────────────────────────────────────────
  const loadOlder = async () => {
    if (!messages.length || loadingOlder) return;
    setLoadingOlder(true);
    const oldest = messages[0];
    const { data } = await supabase
      .from("messages")
      .select("id,user_id,content,reply_to,attachment_url,attachment_type,created_at")
      .eq("group_id", groupId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(50);
    const older = ((data ?? []) as Message[]).reverse();
    setLoadingOlder(false);
    if (!older.length) { setHasMore(false); return; }
    setMessages((prev) => {
      const map = new Map<string, Message>();
      older.forEach((m) => map.set(m.id, m));
      prev.forEach((m) => map.set(m.id, m));
      return Array.from(map.values()).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    });
    prevMsgCountRef.current += older.length;
    setHasMore(older.length === 50);
  };

  // ── delete conversation ───────────────────────────────────────────────────
  const deleteConvo = async (mode: "dm" | "delete" | "leave") => {
    if (!me) return;
    setShowDeleteSheet(false);
    if (mode === "dm" || mode === "leave") {
      if (mode === "leave") await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", me);
      addHiddenLS(me, groupId);
      nav({ to: "/" });
    } else {
      await supabase.from("groups").delete().eq("id", groupId);
      nav({ to: "/" });
    }
  };

  // ── typing ────────────────────────────────────────────────────────────────
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingUpdateRef = useRef(0);
  const markTyping = useCallback(async () => {
    const now = Date.now();
    if (now - lastTypingUpdateRef.current < 3000) {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(clearTypingSignal, 4000);
      return;
    }
    lastTypingUpdateRef.current = now;
    const currentMe = meRef.current;
    if (!currentMe) return;
    await supabase.from("profiles").update({ last_seen_at: new Date(now + 60000).toISOString() }).eq("id", currentMe);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(clearTypingSignal, 4000);
  }, []);
  const clearTypingSignal = async () => {
    const currentMe = meRef.current;
    if (!currentMe) return;
    await supabase.from("profiles").update({ last_seen_at: new Date().toISOString() }).eq("id", currentMe);
  };

  // ── derived state ─────────────────────────────────────────────────────────
  // Use local group nick > profile name > fallback
  const nameOf = (uid: string) => {
    const local = getGroupNick(groupId, uid);
    if (local) return local;
    const raw = profiles[uid]?.nickname;
    if (!raw) return "…";
    return parseProfile(raw).name;
  };
  const avatarOf = (uid: string): string | null => {
    const raw = profiles[uid]?.nickname;
    if (!raw) return null;
    return parseProfile(raw).avatar;
  };
  const isDM = !!group?.description?.startsWith("__dm__");
  const otherUserId = isDM && me ? parseDmOther(group!.description, me) : null;
  const otherProfile = otherUserId ? profiles[otherUserId] : null;
  const isOtherOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };
  const reactionsFor = (mid: string) => {
    const grouped: Record<string, { count: number; users: string[] }> = {};
    reactions.filter((r) => r.message_id === mid).forEach((r) => {
      if (!grouped[r.emoji]) grouped[r.emoji] = { count: 0, users: [] };
      grouped[r.emoji].count++;
      grouped[r.emoji].users.push(nameOf(r.user_id));
    });
    return grouped;
  };
  const myReactionFor = (mid: string) =>
    reactions.find((r) => r.message_id === mid && r.user_id === me)?.emoji ?? null;

  const visibleMessages = messages.filter((m) => !deletedForMe.has(m.id));
  const searchResults = searchQuery.trim()
    ? visibleMessages.filter((m) => m.content?.toLowerCase().includes(searchQuery.toLowerCase()))
    : visibleMessages;

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <AppLayout chatMode>
      {/* Offline banner */}
      {!isOnline && (
        <div className="flex items-center gap-2 bg-destructive/90 px-4 py-2 text-destructive-foreground text-xs font-medium shrink-0">
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          Reconnecting… Messages may not send until you're back online.
        </div>
      )}

      {/* Upload error banner */}
      {uploadError && (
        <div className="flex items-center gap-2 bg-destructive/90 px-4 py-2 text-destructive-foreground text-xs font-medium shrink-0">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          Upload failed: {uploadError}
        </div>
      )}

      {/* Rate limit banner */}
      {rateLimited && (
        <div className="flex items-center gap-2 bg-amber-600/90 px-4 py-2 text-white text-xs font-medium shrink-0">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          Slow down — you're sending too fast. Wait a moment.
        </div>
      )}

      {/* Header */}
      <header className="z-20 flex items-center gap-2 border-b border-border bg-background/95 px-3 py-3 backdrop-blur shrink-0">
        <button onClick={() => nav({ to: "/" })} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-secondary hover:bg-accent">
          <ArrowLeft className="h-5 w-5" />
        </button>

        {isDM ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="relative shrink-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent font-semibold text-sm">
                {(otherProfile?.nickname ?? "?").slice(0, 2).toUpperCase()}
              </div>
              {otherProfile && (
                <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background ${isOtherOnline(otherProfile.last_seen_at) ? "bg-green-500" : "bg-muted"}`} />
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold">{otherProfile?.nickname ?? "Direct Message"}</div>
              <div className="text-xs text-muted-foreground flex items-center gap-1">
                <MessageSquare className="h-3 w-3 shrink-0" />
                {otherProfile ? (isOtherOnline(otherProfile.last_seen_at) ? "Online" : "Offline") : "Private message"}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent text-xl">
              {group?.emoji ?? "💬"}
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold">{group?.name ?? "Loading…"}</div>
              <div className="text-xs text-muted-foreground truncate">{Object.keys(profiles).length} members</div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1 shrink-0">
          <button onClick={() => { setShowSearch((s) => !s); setSearchQuery(""); }} className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary hover:bg-accent" title="Search messages">
            <Search className="h-5 w-5" />
          </button>
          {!isDM && (
            <button onClick={() => setShowMembers(true)} className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary hover:bg-accent" title="Members">
              <Users className="h-5 w-5" />
            </button>
          )}
          <button onClick={() => setShowDeleteSheet(true)} className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary hover:bg-accent text-muted-foreground" title="Delete / Leave">
            <Trash2 className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Search bar */}
      {showSearch && (
        <div className="flex items-center gap-2 border-b border-border bg-background px-3 py-2 shrink-0">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {searchQuery && (
            <span className="text-xs text-muted-foreground">{searchResults.length} result{searchResults.length !== 1 ? "s" : ""}</span>
          )}
          <button onClick={() => { setShowSearch(false); setSearchQuery(""); }} className="h-7 w-7 rounded-xl hover:bg-accent flex items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto px-3 py-4 space-y-3 min-h-0">
        {/* Load older button */}
        {hasMore && !searchQuery && (
          <div className="flex justify-center py-1">
            <button
              onClick={loadOlder}
              disabled={loadingOlder}
              className="flex items-center gap-1.5 rounded-full border border-border bg-secondary px-4 py-1.5 text-xs text-muted-foreground hover:bg-accent disabled:opacity-50"
            >
              {loadingOlder ? "Loading…" : "Load older messages"}
            </button>
          </div>
        )}
        {(searchQuery ? searchResults : visibleMessages).map((m) => {
          const mine = m.user_id === me;
          const reply = m.reply_to ? messages.find((x) => x.id === m.reply_to) : null;
          const rxs = reactionsFor(m.id);
          const myRx = myReactionFor(m.id);
          const nick = nameOf(m.user_id);
          const highlight = searchQuery && m.content?.toLowerCase().includes(searchQuery.toLowerCase());

          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"} ${highlight ? "ring-2 ring-primary/30 rounded-2xl" : ""}`}>
              <div className={`max-w-[82%] ${mine ? "items-end" : "items-start"} flex flex-col gap-1`}>
                {!mine && (
                  <button
                    onClick={() => profiles[m.user_id] && setShowProfile(profiles[m.user_id])}
                    className="px-1 text-xs text-muted-foreground hover:text-foreground max-w-[180px] truncate text-left"
                  >
                    {nick}
                  </button>
                )}
                <div
                  onClick={() => reactingTo === m.id ? setReactingTo(null) : (setReactingTo(m.id), setShowReactors(null))}
                  className={`relative rounded-2xl px-4 py-2.5 cursor-pointer select-none ${
                    mine ? "gradient-primary text-primary-foreground shadow-glow" : "bg-card text-card-foreground border border-border"
                  }`}
                >
                  {reply && (
                    <div className={`mb-2 rounded-xl px-3 py-1.5 text-xs ${mine ? "bg-black/20" : "bg-accent"}`}>
                      <div className="font-medium opacity-80 truncate max-w-[160px]">{nameOf(reply.user_id)}</div>
                      <div className="line-clamp-1 opacity-80">
                        {reply.content ?? (reply.attachment_type === "image" ? "📷 image" : "📎 attachment")}
                      </div>
                    </div>
                  )}
                  {m.attachment_url && m.attachment_type === "image" && (
                    <img
                      src={m.attachment_url}
                      alt=""
                      onClick={(e) => { e.stopPropagation(); setLightbox(m.attachment_url); }}
                      className="mb-1 max-h-56 w-full rounded-xl object-cover cursor-zoom-in"
                    />
                  )}
                  {m.attachment_url && m.attachment_type === "voice" && <VoicePlayer src={m.attachment_url} mine={mine} />}
                  {m.attachment_url && m.attachment_type === "file" && (
                    <a href={m.attachment_url} target="_blank" rel="noreferrer" className="mb-1 flex items-center gap-2 underline" onClick={(e) => e.stopPropagation()}>
                      <Paperclip className="h-4 w-4 shrink-0" /> Open file
                    </a>
                  )}
                  {m.content && (
                    <div className="whitespace-pre-wrap break-words">
                      {searchQuery && m.content.toLowerCase().includes(searchQuery.toLowerCase())
                        ? highlightText(m.content, searchQuery)
                        : m.content}
                    </div>
                  )}
                  <div className="mt-1 text-right text-[10px] opacity-60">
                    {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </div>
                </div>

                {Object.keys(rxs).length > 0 && (
                  <div className="flex flex-wrap gap-1 px-1">
                    {Object.entries(rxs).map(([e, { count, users }]) => (
                      <button
                        key={e}
                        onClick={() => {
                          if (showReactors === `${m.id}-${e}`) { setShowReactors(null); }
                          else { setShowReactors(`${m.id}-${e}`); toggleReaction(m.id, e); }
                        }}
                        className={`rounded-full px-2.5 py-0.5 text-xs transition ${myRx === e ? "gradient-primary text-primary-foreground shadow-glow" : "bg-secondary hover:bg-accent"}`}
                        title={users.join(", ")}
                      >
                        {e} {count}
                        {showReactors === `${m.id}-${e}` && <span className="ml-1 opacity-70 text-[10px]">· {users.join(", ")}</span>}
                      </button>
                    ))}
                  </div>
                )}

                {reactingTo === m.id && (
                  <div className={`flex flex-wrap gap-1 rounded-2xl border border-border bg-popover p-2 shadow-glow ${mine ? "justify-end" : ""}`}>
                    {REACTION_EMOJIS.map((e) => (
                      <button key={e} onClick={() => toggleReaction(m.id, e)} className={`h-9 w-9 rounded-xl text-lg hover:bg-accent transition ${myRx === e ? "bg-accent ring-2 ring-primary" : ""}`}>{e}</button>
                    ))}
                    <button onClick={() => { setReplyTo(m); setReactingTo(null); }} className="flex items-center gap-1 rounded-xl px-2.5 text-xs hover:bg-accent">
                      <Reply className="h-3.5 w-3.5" /> Reply
                    </button>
                    {mine && (
                      <button onClick={() => { setShowDeleteMsgSheet(m); setReactingTo(null); }} className="flex items-center gap-1 rounded-xl px-2.5 text-xs text-destructive hover:bg-destructive/10">
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {visibleMessages.length === 0 && !searchQuery && (
          <div className="py-12 text-center text-muted-foreground">No messages yet. Say hi 👋</div>
        )}
        {searchQuery && searchResults.length === 0 && (
          <div className="py-12 text-center text-muted-foreground">No messages match "{searchQuery}"</div>
        )}
        <div style={{ height: 4 }} />
      </div>

      {/* Read receipts for DMs */}
      {isDM && otherProfile && (() => {
        const lastMyMsg = [...visibleMessages].reverse().find((m) => m.user_id === me);
        if (!lastMyMsg) return null;
        const otherSeenTime = new Date(otherProfile.last_seen_at).getTime();
        const msgTime = new Date(lastMyMsg.created_at).getTime();
        const otherTyping = otherSeenTime > Date.now() + 5000;
        if (!otherTyping && otherSeenTime > msgTime && otherSeenTime <= Date.now() + 30000) {
          return (
            <div className="flex justify-end px-4 pb-0.5 shrink-0">
              <span className="text-[10px] text-muted-foreground">✓✓ Seen</span>
            </div>
          );
        }
        return null;
      })()}

      {typingUsers.length > 0 && (
        <div className="px-5 py-1 shrink-0">
          <span className="text-xs text-muted-foreground italic">{typingUsers.join(", ")} {typingUsers.length === 1 ? "is" : "are"} typing…</span>
        </div>
      )}

      {!isAtBottom && newMsgCount > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-36 z-30 flex justify-center">
          <button onClick={scrollToBottom} className="pointer-events-auto flex items-center gap-2 rounded-full gradient-primary px-4 py-2 text-xs text-primary-foreground shadow-glow">
            <ChevronDown className="h-4 w-4" />
            {newMsgCount} new message{newMsgCount > 1 ? "s" : ""}
          </button>
        </div>
      )}

      <Composer
        text={text}
        setText={setText}
        replyTo={replyTo}
        setReplyTo={setReplyTo}
        nameOf={nameOf}
        onSend={() => send()}
        onUpload={upload}
        onTyping={markTyping}
        rateLimited={rateLimited}
      />

      {/* Members panel */}
      {showMembers && !isDM && (
        <MembersPanel
          me={me}
          groupId={groupId}
          group={group}
          profiles={profiles}
          onClose={() => setShowMembers(false)}
          onNicknameUpdated={(nickname) => { if (me) setProfiles((p) => ({ ...p, [me]: { ...p[me], nickname } })); }}
          onGroupUpdated={(update) => setGroup((g) => g ? { ...g, ...update } : g)}
          onKick={kickMember}
          onViewProfile={setShowProfile}
        />
      )}

      {/* Member profile modal */}
      {showProfile && (
        <MemberProfileModal
          profile={showProfile}
          me={me}
          onClose={() => setShowProfile(null)}
          onProfileUpdated={(encoded) => {
            if (me) setProfiles((p) => ({ ...p, [me]: { ...p[me], nickname: encoded } }));
          }}
        />
      )}

      {/* Group edit sheet (header pencil) */}
      {showGroupEdit && !isDM && me === group?.created_by && (
        <GroupEditSheet
          group={group!}
          onClose={() => setShowGroupEdit(false)}
          onSaved={(update) => { setGroup((g) => g ? { ...g, ...update } : g); setShowGroupEdit(false); }}
          groupId={groupId}
        />
      )}

      {/* Lightbox */}
      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur" onClick={() => setLightbox(null)}>
          <button className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-2xl bg-white/10 text-white" onClick={() => setLightbox(null)}>
            <X className="h-5 w-5" />
          </button>
          <img src={lightbox} alt="" className="max-h-[90vh] max-w-[95vw] rounded-2xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}

      {/* Delete message sheet */}
      {showDeleteMsgSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center" onClick={() => setShowDeleteMsgSheet(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl">
            <h2 className="text-base font-semibold mb-1">Delete message</h2>
            <p className="text-sm text-muted-foreground mb-4">Who should the message be deleted for?</p>
            <div className="flex flex-col gap-2">
              <button onClick={() => deleteForEveryone(showDeleteMsgSheet)} className="h-12 w-full rounded-2xl bg-destructive text-destructive-foreground font-medium hover:opacity-90">
                Delete for Everyone
              </button>
              <button onClick={() => deleteForMe(showDeleteMsgSheet)} className="h-12 w-full rounded-2xl bg-secondary text-foreground hover:bg-accent">
                Delete for Me
              </button>
              <button onClick={() => setShowDeleteMsgSheet(null)} className="h-11 w-full rounded-2xl text-muted-foreground hover:bg-accent text-sm">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / leave conversation sheet */}
      {showDeleteSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center" onClick={() => setShowDeleteSheet(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl">
            {isDM ? (
              <>
                <h2 className="text-lg font-semibold mb-1">Delete Conversation</h2>
                <p className="text-sm text-muted-foreground mb-5">This removes the conversation from your list. The other person won't be notified.</p>
                <div className="flex gap-2">
                  <button onClick={() => setShowDeleteSheet(false)} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Cancel</button>
                  <button onClick={() => deleteConvo("dm")} className="h-11 flex-1 rounded-2xl bg-destructive text-destructive-foreground hover:opacity-90">Delete</button>
                </div>
              </>
            ) : me === group?.created_by ? (
              <>
                <h2 className="text-lg font-semibold mb-1">Delete Group</h2>
                <p className="text-sm text-muted-foreground mb-5">Permanently deletes <strong>{group?.name}</strong> and all its messages for everyone.</p>
                <div className="flex gap-2">
                  <button onClick={() => setShowDeleteSheet(false)} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Cancel</button>
                  <button onClick={() => deleteConvo("delete")} className="h-11 flex-1 rounded-2xl bg-destructive text-destructive-foreground hover:opacity-90">Delete for Everyone</button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-lg font-semibold mb-1">Leave Conversation</h2>
                <p className="text-sm text-muted-foreground mb-5">You'll leave <strong>{group?.name}</strong> and it will be removed from your list.</p>
                <div className="flex gap-2">
                  <button onClick={() => setShowDeleteSheet(false)} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Cancel</button>
                  <button onClick={() => deleteConvo("leave")} className="h-11 flex-1 rounded-2xl bg-destructive text-destructive-foreground hover:opacity-90">Leave &amp; Hide</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </AppLayout>
  );
}

// ── Search highlight ──────────────────────────────────────────────────────────
function highlightText(text: string, query: string) {
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-primary/30 text-inherit rounded px-0.5">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

// ── VoicePlayer ───────────────────────────────────────────────────────────────
function VoicePlayer({ src, mine }: { src: string; mine: boolean }) {
  return (
    <div className={`mb-1 flex items-center gap-2 rounded-xl ${mine ? "bg-black/15" : "bg-accent"} p-2`}>
      <Mic className="h-4 w-4 shrink-0 opacity-60" />
      <audio controls src={src} className="h-8 min-w-0 flex-1" style={{ maxWidth: "180px" }} onClick={(e) => e.stopPropagation()} preload="metadata" />
    </div>
  );
}

// ── Composer ──────────────────────────────────────────────────────────────────
function Composer({
  text, setText, replyTo, setReplyTo, nameOf, onSend, onUpload, onTyping, rateLimited,
}: {
  text: string; setText: (s: string) => void;
  replyTo: Message | null; setReplyTo: (m: Message | null) => void;
  nameOf: (uid: string) => string;
  onSend: () => void; onUpload: (f: File, type: "image" | "file" | "voice") => void;
  onTyping: () => void; rateLimited: boolean;
}) {
  const [showEmoji, setShowEmoji] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recDuration, setRecDuration] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const getSupportedMimeType = () => {
    const types = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
    return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  };

  const startRec = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = getSupportedMimeType();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      chunksRef.current = [];
      setRecDuration(0);
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
        const finalMime = rec.mimeType || mimeType || "audio/webm";
        const ext = finalMime.includes("ogg") ? "ogg" : finalMime.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(chunksRef.current, { type: finalMime });
        if (blob.size < 100) return;
        await onUpload(new File([blob], `voice-${Date.now()}.${ext}`, { type: finalMime }), "voice");
      };
      rec.start(250);
      recRef.current = rec;
      setRecording(true);
      timerRef.current = setInterval(() => setRecDuration((d) => d + 1), 1000);
    } catch {
      alert("Microphone access denied.");
    }
  };

  const stopRec = () => { if (recRef.current?.state === "recording") recRef.current.stop(); setRecording(false); if (timerRef.current) clearInterval(timerRef.current); };
  const cancelRec = () => {
    if (recRef.current?.state === "recording") {
      recRef.current.ondataavailable = null;
      recRef.current.onstop = null;
      recRef.current.stop();
      recRef.current.stream?.getTracks().forEach((t) => t.stop());
    }
    chunksRef.current = [];
    setRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
    setRecDuration(0);
  };

  const fmtDuration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  return (
    <div className="border-t border-border bg-background px-3 py-2 shrink-0">
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-2xl bg-accent px-3 py-2 text-sm">
          <Reply className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted-foreground truncate">Replying to {nameOf(replyTo.user_id)}</div>
            <div className="truncate text-sm">{replyTo.content ?? (replyTo.attachment_type === "image" ? "📷 image" : "📎 attachment")}</div>
          </div>
          <button onClick={() => setReplyTo(null)} className="h-7 w-7 rounded-xl hover:bg-background flex items-center justify-center"><X className="h-4 w-4" /></button>
        </div>
      )}
      {showEmoji && (
        <div className="mb-2 rounded-2xl border border-border bg-popover p-2">
          <div className="flex items-center justify-between mb-1.5 px-0.5">
            <span className="text-xs font-medium text-muted-foreground">Pick an emoji</span>
            <button onClick={() => setShowEmoji(false)} className="h-6 w-6 rounded-lg hover:bg-accent flex items-center justify-center"><X className="h-3.5 w-3.5" /></button>
          </div>
          <div className="flex flex-wrap gap-1">
            {["😀","😂","😍","😎","🤔","😴","😭","🥳","😅","🫡","🥹","😤","🤩","🫶","💀","🔥","💯","🎉","👍","👎","🙏","💪","✅","❤️","💙","💚","🧪","⚗️","🔬","🚀","✨","🎯"].map((e) => (
              <button key={e} onClick={() => { setText(text + e); }} className="h-9 w-9 rounded-xl text-lg hover:bg-accent">{e}</button>
            ))}
          </div>
        </div>
      )}
      {recording ? (
        <div className="flex items-center gap-2">
          <button onClick={cancelRec} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary hover:bg-accent text-muted-foreground"><X className="h-5 w-5" /></button>
          <div className="flex-1 flex items-center gap-2 rounded-2xl border border-red-500/50 bg-red-500/10 px-4 py-3">
            <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-sm font-medium text-red-500">{fmtDuration(recDuration)}</span>
            <span className="text-xs text-muted-foreground">Recording…</span>
          </div>
          <button onClick={stopRec} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl gradient-primary text-primary-foreground shadow-glow"><Send className="h-5 w-5" /></button>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <input type="file" ref={imgRef} accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f, "image"); e.target.value = ""; }} />
          <input type="file" ref={fileRef} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f, "file"); e.target.value = ""; }} />
          <button onClick={() => imgRef.current?.click()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary hover:bg-accent"><ImageIcon className="h-5 w-5" /></button>
          <button onClick={() => fileRef.current?.click()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary hover:bg-accent"><Paperclip className="h-5 w-5" /></button>
          <button onClick={() => setShowEmoji((s) => !s)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary hover:bg-accent"><Smile className="h-5 w-5" /></button>
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); onTyping(); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend(); } }}
            rows={1}
            placeholder={rateLimited ? "Slow down…" : "Message…"}
            disabled={rateLimited}
            className="max-h-28 min-h-[44px] flex-1 resize-none rounded-2xl border border-border bg-input px-4 py-3 outline-none focus:border-primary disabled:opacity-50"
          />
          {text.trim() ? (
            <button onClick={onSend} disabled={rateLimited} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl gradient-primary text-primary-foreground shadow-glow disabled:opacity-50"><Send className="h-5 w-5" /></button>
          ) : (
            <button onClick={startRec} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl gradient-primary text-primary-foreground shadow-glow"><Mic className="h-5 w-5" /></button>
          )}
        </div>
      )}
    </div>
  );
}

// ── MemberProfileModal ────────────────────────────────────────────────────────
function MemberProfileModal({ profile, me, onClose, onProfileUpdated }: {
  profile: Profile; me: string | null; onClose: () => void;
  onProfileUpdated?: (newNickname: string) => void;
}) {
  const isSelf = profile.id === me;
  const pd = parseProfile(profile.nickname);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(pd.name);
  const [editBio, setEditBio] = useState(pd.bio ?? "");
  const [editAvatar, setEditAvatar] = useState(pd.avatar ?? "");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);

  const isOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };
  const online = isOnline(profile.last_seen_at);
  const hue = profile.id.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
  const initials = pd.name.slice(0, 2).toUpperCase();

  const uploadAvatarFn = async (file: File) => {
    if (!me) return;
    setUploadingAvatar(true);
    try {
      const compressed = await compressImage(file);
      const path = `avatars/${me}.jpg`;
      await supabase.storage.from("chat-uploads").remove([path]);
      const { error } = await supabase.storage.from("chat-uploads").upload(path, compressed, { contentType: "image/jpeg", upsert: true });
      if (error) throw error;
      const { data } = supabase.storage.from("chat-uploads").getPublicUrl(path);
      setEditAvatar(data.publicUrl + "?t=" + Date.now());
    } catch (e) { alert("Avatar upload failed"); }
    setUploadingAvatar(false);
  };

  const saveProfile = async () => {
    if (!me || !editName.trim()) return;
    setSaving(true);
    const encoded = encodeProfile(editName, editBio, editAvatar);
    const { error } = await supabase.from("profiles").update({ nickname: encoded }).eq("id", me);
    setSaving(false);
    if (error) { alert("Save failed: " + error.message); return; }
    onProfileUpdated?.(encoded);
    setEditing(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-t-2xl border border-border bg-card p-6 sm:rounded-2xl">
        {!editing ? (
          <>
            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                {editAvatar || pd.avatar ? (
                  <img src={editAvatar || pd.avatar!} alt="" className="h-20 w-20 rounded-full object-cover border-2 border-border" />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full text-2xl font-bold text-white" style={{ background: `hsl(${hue}, 65%, 45%)` }}>
                    {initials}
                  </div>
                )}
                <span className={`absolute bottom-1 right-1 h-4 w-4 rounded-full border-2 border-card ${online ? "bg-green-500" : "bg-muted"}`} />
              </div>
              <div className="text-center">
                <div className="text-xl font-semibold">{pd.name}{isSelf ? " (you)" : ""}</div>
                {pd.bio && <p className="mt-1 text-sm text-muted-foreground max-w-[220px] text-center">{pd.bio}</p>}
                <div className={`mt-1.5 text-sm font-medium ${online ? "text-green-500" : "text-muted-foreground"}`}>
                  {online ? "● Online" : "○ Offline"}
                </div>
                {!online && (
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Last seen {new Date(profile.last_seen_at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button onClick={onClose} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Close</button>
              {isSelf && <button onClick={() => setEditing(true)} className="h-11 flex-1 rounded-2xl gradient-primary text-primary-foreground shadow-glow">Edit Profile</button>}
            </div>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold mb-4">Edit Your Profile</h2>
            <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadAvatarFn(f); e.target.value = ""; }} />
            <div className="flex flex-col items-center mb-4">
              <button onClick={() => avatarRef.current?.click()} disabled={uploadingAvatar} className="relative group">
                {editAvatar ? (
                  <img src={editAvatar} alt="" className="h-20 w-20 rounded-full object-cover border-2 border-border" />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full text-2xl font-bold text-white" style={{ background: `hsl(${hue}, 65%, 45%)` }}>
                    {editName.slice(0, 2).toUpperCase() || "??"}
                  </div>
                )}
                <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition">
                  <ImageIcon className="h-6 w-6 text-white" />
                </div>
              </button>
              <span className="mt-1.5 text-xs text-muted-foreground">{uploadingAvatar ? "Uploading…" : "Tap to change photo"}</span>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Display name</label>
                <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Your name" className="mt-1 h-11 w-full rounded-2xl border border-border bg-input px-4 outline-none focus:border-primary" />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Bio <span className="opacity-50">(optional)</span></label>
                <textarea value={editBio} onChange={(e) => setEditBio(e.target.value)} placeholder="A short bio about yourself…" rows={3} className="mt-1 w-full rounded-2xl border border-border bg-input px-4 py-3 outline-none focus:border-primary resize-none text-sm" />
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setEditing(false)} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Cancel</button>
              <button onClick={saveProfile} disabled={saving || !editName.trim()} className="h-11 flex-1 rounded-2xl gradient-primary text-primary-foreground shadow-glow disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── GroupEditSheet ────────────────────────────────────────────────────────────
function GroupEditSheet({ group, groupId, onClose, onSaved }: {
  group: GroupInfo; groupId: string;
  onClose: () => void; onSaved: (u: Partial<GroupInfo>) => void;
}) {
  const [name, setName] = useState(group.name);
  const [emoji, setEmoji] = useState(group.emoji);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const { error } = await supabase.from("groups").update({ name: name.trim(), emoji }).eq("id", groupId);
    setBusy(false);
    if (error) { alert("Failed to save: " + error.message); return; }
    onSaved({ name: name.trim(), emoji });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/70 backdrop-blur sm:items-center" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-2xl border border-border bg-card p-5 sm:rounded-2xl">
        <h2 className="text-lg font-semibold mb-1">Edit Group</h2>
        <p className="text-sm text-muted-foreground mb-4">Change the group name or icon.</p>
        <div className="flex flex-wrap gap-2 mb-4">
          {GROUP_EMOJIS.map((e) => (
            <button key={e} onClick={() => setEmoji(e)} className={`h-10 w-10 rounded-xl text-xl transition ${emoji === e ? "bg-primary text-primary-foreground shadow-glow" : "bg-secondary hover:bg-accent"}`}>{e}</button>
          ))}
        </div>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="Group name" className="h-12 w-full rounded-2xl border border-border bg-input px-4 text-foreground outline-none focus:border-primary mb-4" />
        <div className="flex gap-2">
          <button onClick={onClose} className="h-11 flex-1 rounded-2xl bg-secondary text-foreground hover:bg-accent">Cancel</button>
          <button onClick={save} disabled={busy || !name.trim()} className="h-11 flex-1 rounded-2xl gradient-primary text-primary-foreground shadow-glow disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

// ── MembersPanel ──────────────────────────────────────────────────────────────
function MembersPanel({ me, groupId, group, profiles, onClose, onNicknameUpdated, onGroupUpdated, onKick, onViewProfile }: {
  me: string | null; groupId: string; group: GroupInfo | null;
  profiles: Record<string, Profile>;
  onClose: () => void;
  onNicknameUpdated: (n: string) => void;
  onGroupUpdated: (u: Partial<GroupInfo>) => void;
  onKick: (uid: string) => void;
  onViewProfile: (p: Profile) => void;
}) {
  const mine = me ? profiles[me] : null;
  const [nickname, setNickname] = useState(mine?.nickname ?? "");
  const [saving, setSaving] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showGroupEdit, setShowGroupEdit] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => { setNickname(mine?.nickname ?? ""); }, [mine?.nickname]);

  const save = async () => {
    if (!me || !nickname.trim()) return;
    setSaving(true);
    await supabase.from("profiles").update({ nickname: nickname.trim() }).eq("id", me);
    setSaving(false);
    onNicknameUpdated(nickname.trim());
  };

  const isOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };

  const inviteUrl = typeof window !== "undefined" ? `${window.location.origin}/chat/${groupId}` : "";
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(inviteUrl)}&bgcolor=ffffff&color=000000&margin=10`;
  const copyLink = async () => {
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const banned = parseBanned(group?.description ?? null);
  const activeProfiles = Object.values(profiles).filter((p) => !banned.includes(p.id));

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-background/70 backdrop-blur" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-sm flex-col border-l border-border bg-card">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h2 className="text-lg font-semibold">Members</h2>
          <div className="flex gap-2">
            {me === group?.created_by && (
              <button onClick={() => setShowGroupEdit(true)} className="flex h-9 items-center gap-1.5 rounded-xl bg-secondary px-3 text-sm hover:bg-accent">
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
            )}
            <button onClick={() => setShowInvite((s) => !s)} className="flex h-9 items-center gap-1.5 rounded-xl bg-secondary px-3 text-sm hover:bg-accent">
              <UserPlus className="h-4 w-4" /> Add
            </button>
            <button onClick={onClose} className="h-9 w-9 rounded-xl hover:bg-accent flex items-center justify-center"><X className="h-4 w-4" /></button>
          </div>
        </div>

        {showInvite && (
          <div className="border-b border-border p-4 space-y-3">
            <p className="text-xs text-muted-foreground">Share this link or QR code. Anyone who opens it joins automatically.</p>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-input px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{inviteUrl}</span>
              <button onClick={copyLink} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-secondary hover:bg-accent">
                {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <div className="flex justify-center">
              <img src={qrUrl} alt="QR code" className="h-40 w-40 rounded-2xl border border-border bg-white p-1" />
            </div>
          </div>
        )}

        {me && (
          <div className="border-b border-border p-4">
            <label className="text-xs font-medium text-muted-foreground">Your nickname</label>
            <div className="mt-2 flex gap-2">
              <input value={nickname} onChange={(e) => setNickname(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="Enter nickname" className="h-11 flex-1 rounded-2xl border border-border bg-input px-4 outline-none focus:border-primary" />
              <button onClick={save} disabled={saving || !nickname.trim()} className="h-11 rounded-2xl gradient-primary px-4 text-sm text-primary-foreground shadow-glow disabled:opacity-50">{saving ? "…" : "Save"}</button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2">
          <div className="px-2 pb-2 text-xs font-medium text-muted-foreground">{activeProfiles.length} member{activeProfiles.length !== 1 ? "s" : ""}</div>
          <MemberList
            profiles={activeProfiles}
            me={me}
            groupId={groupId}
            group={group}
            onViewProfile={onViewProfile}
            onKick={onKick}
          />
        </div>
      </div>

      {showGroupEdit && group && me === group.created_by && (
        <GroupEditSheet
          group={group}
          groupId={groupId}
          onClose={() => setShowGroupEdit(false)}
          onSaved={(u) => { onGroupUpdated(u); setShowGroupEdit(false); }}
        />
      )}
    </div>
  );
}

// ── NickEditor ────────────────────────────────────────────────────────────────
function NickEditor({ groupId, userId, currentNick, onDone }: {
  groupId: string; userId: string; currentNick: string; onDone: () => void;
}) {
  const [val, setVal] = useState(currentNick);
  const save = () => {
    const trimmed = val.trim();
    if (trimmed) setGroupNickLS(groupId, userId, trimmed);
    else localStorage.removeItem(`lc_gnick_${groupId}_${userId}`);
    onDone();
    // Force a refresh so nameOf picks up the new value
    window.dispatchEvent(new Event("lc_nick_updated"));
  };
  return (
    <div className="mt-2 flex gap-2 pl-[52px]">
      <input
        autoFocus
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") onDone(); }}
        placeholder="Set a local nickname…"
        className="h-9 flex-1 rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary"
      />
      <button onClick={save} className="h-9 rounded-xl gradient-primary px-3 text-xs text-primary-foreground shadow-glow">Save</button>
      <button onClick={onDone} className="h-9 rounded-xl bg-secondary px-3 text-xs hover:bg-accent">✕</button>
    </div>
  );
}

// ── MemberList ────────────────────────────────────────────────────────────────
function MemberList({ profiles, me, groupId, group, onViewProfile, onKick }: {
  profiles: Profile[]; me: string | null; groupId: string;
  group: { created_by: string } | null;
  onViewProfile: (p: Profile) => void;
  onKick: (uid: string) => void;
}) {
  const [editingNick, setEditingNick] = useState<string | null>(null);
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    const h = () => forceUpdate((n) => n + 1);
    window.addEventListener("lc_nick_updated", h);
    return () => window.removeEventListener("lc_nick_updated", h);
  }, []);

  const isOnline = (last: string) => {
    const t = new Date(last).getTime();
    return t > Date.now() + 5000 || Date.now() - t < 60_000;
  };

  return (
    <>
      {profiles.map((p) => {
        const pd = parseProfile(p.nickname);
        const hue = p.id.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
        const localNick = getGroupNick(groupId, p.id);
        const displayName = localNick || pd.name;
        return (
          <div key={p.id} className="rounded-2xl p-3 hover:bg-accent/50">
            <div className="flex items-center gap-3">
              <button onClick={() => onViewProfile(p)} className="relative shrink-0 hover:ring-2 hover:ring-primary rounded-full">
                {pd.avatar ? (
                  <img src={pd.avatar} alt="" className="h-10 w-10 rounded-full object-cover" />
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full font-medium text-sm text-white" style={{ background: `hsl(${hue}, 65%, 45%)` }}>
                    {pd.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${isOnline(p.last_seen_at) ? "bg-green-500" : "bg-muted"}`} />
              </button>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-sm truncate">
                  {displayName}{p.id === me ? " (you)" : ""}
                  {localNick && <span className="ml-1 text-[10px] text-muted-foreground opacity-60">custom</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {new Date(p.last_seen_at).getTime() > Date.now() + 5000 ? "✏️ typing…" : isOnline(p.last_seen_at) ? "Online" : "Offline"}
                </div>
              </div>
              {p.id !== me && (
                <button
                  onClick={() => setEditingNick(editingNick === p.id ? null : p.id)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground hover:bg-accent"
                  title="Set local nickname"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              {group && me === group.created_by && p.id !== me && (
                <button
                  onClick={() => onKick(p.id)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
                  title="Kick member"
                >
                  <UserX className="h-4 w-4" />
                </button>
              )}
            </div>
            {editingNick === p.id && (
              <NickEditor groupId={groupId} userId={p.id} currentNick={localNick ?? ""} onDone={() => setEditingNick(null)} />
            )}
          </div>
        );
      })}
    </>
  );
}
