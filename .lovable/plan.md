# Laboratory Chatbox — Build Plan

A mobile-first group chat + notes app with dark-first design and indigo accents.

## Backend (Lovable Cloud)

Enable Lovable Cloud (managed Postgres + Auth + Storage). Auth uses anonymous/auto sign-in so there's no login page — a user row is created on first visit and persisted in localStorage via the Supabase session.

### Tables (all with RLS)

- `profiles` — `id (uuid, = auth.uid)`, `nickname`, `last_seen_at`, `created_at`. Online = `last_seen_at` within 30s.
- `groups` — `id`, `name`, `emoji`, `description`, `created_by`, `created_at`.
- `group_members` — `id`, `group_id`, `user_id`, `joined_at`. Unique on (group_id, user_id).
- `messages` — `id`, `group_id`, `user_id`, `content`, `reply_to (nullable fk)`, `attachment_url`, `attachment_type` (image/file/voice), `created_at`.
- `reactions` — `id`, `message_id`, `user_id`, `emoji`. Unique on (message_id, user_id, emoji).
- `notes` — `id`, `user_id`, `title`, `body (markdown)`, `updated_at`.

### Storage
One public bucket `chat-uploads` for images, files, and voice clips.

### RLS summary
- `profiles`: anyone authenticated can read; user can update own row.
- `groups`: any authenticated user can read/create; only `created_by` can delete.
- `group_members`: members of a group can read its members; users can insert/delete their own row.
- `messages` + `reactions`: any authenticated user can read/write (matching "open lab chat" vibe). Delete only own.
- `notes`: strictly user-scoped (select/insert/update/delete where `user_id = auth.uid`).

## Frontend

### Routes (TanStack Start)
- `/` — Home: grid of group cards (emoji + name + description + member count). "New group" dialog with emoji picker. Long-press / menu to delete (only if you created it).
- `/chat/$groupId` — Chat: message list (last 50, polled every 6s), composer with file/image/voice attach + emoji, tap a message to reply or react. Right side / drawer on mobile = Members panel (online dot + editable own nickname).
- `/notes` — Personal notes: list + editor with markdown preview, create/edit/delete.
- Bottom nav (mobile) with Chats / Notes / theme toggle.

### Data
TanStack Query throughout. Messages query refetches every 6000ms while chat is mounted. A small heartbeat updates `profiles.last_seen_at` every 20s.

### Design system (`src/styles.css`)
- Dark default: `--background: oklch(...)` ≈ `#0a0a0f`, foreground near-white, `--card` slightly lifted, `--primary` = indigo-600, `--accent` = indigo glow.
- Light theme variant with same indigo accent.
- `--radius: 1rem` for rounded-2xl. Soft elevation shadow token. Large touch targets (min 44px).
- Theme toggle persisted in `localStorage` (`theme` key), applied by toggling `.dark` on `<html>`.

### Components
- `GroupCard`, `NewGroupDialog`, `EmojiPicker` (lightweight, hand-picked set), `MessageList`, `MessageBubble`, `ReplyPreview`, `ReactionBar`, `Composer`, `VoiceRecorder` (MediaRecorder API), `MembersPanel`, `NoteEditor`, `ThemeToggle`, `BottomNav`.

## Out of scope for v1
- Real-time websockets (polling only, per spec).
- Push notifications.
- Per-group permissions beyond "creator can delete".

## Technical notes
- File uploads go through a server function that pipes to the `chat-uploads` bucket and returns the public URL.
- Voice messages: MediaRecorder → webm blob → same upload path, rendered with `<audio controls>`.
- Markdown notes rendered with `react-markdown` + `remark-gfm`.
- Anonymous auth: on app load, if no session, call `supabase.auth.signInAnonymously()`, then upsert a `profiles` row.

Ready to build on confirmation.