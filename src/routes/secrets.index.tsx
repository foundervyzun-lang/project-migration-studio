import { MediaFramer } from "@/components/vyzun/MediaFramer";
import { framedRect, type MediaFraming } from "@/lib/media/framing";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ImagePlus, MessageCircle, X } from "lucide-react";
import { REACTIONS, useVyzun, type ReactionKey } from "@/lib/vyzun-store";
import { cn } from "@/lib/utils";
import { SecretCard } from "@/components/vyzun/SecretCard";
import { CampusRadar } from "@/components/vyzun/CampusRadar";
import { PaidActionSheet, type PaidAction } from "@/components/vyzun/PaidActionSheet";
import { SendSecretPanel } from "@/components/vyzun/SendSecretPanel";
import { SuspenseReveals } from "@/components/vyzun/SuspenseReveals";
import { MessageSafetyMenu } from "@/components/vyzun/MessageSafetyMenu";
import { useVyzunSession } from "@/hooks/use-vyzun-session";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { moderateMessage } from "@/lib/message-safety.functions";
import { BLOCKED_WORDS_MESSAGE, containsBlockedWords, safetyErrorMessage } from "@/lib/safety";
import { sanitizeText, validateImageFile, validateUploadPath } from "@/lib/sanitize";
import { isHttpMediaUrl, REEL_MEDIA_BUCKET, resolvePermanentMediaUrl } from "@/lib/reel-feed";
import { invalidateLocalCache } from "@/lib/local-cache";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/secrets/")({
  validateSearch: (search: Record<string, unknown>): { to?: string; tab?: "inbox" | "feed" | "map" } => ({
    ...(typeof search['to'] === "string" ? { to: search['to'].replace(/^@/, "").slice(0, 30) } : {}),
    ...(search['tab'] === "inbox" || search['tab'] === "feed" || search['tab'] === "map" ? { tab: search['tab'] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "VYZUN Secrets — Anonymous Inbox, Vibe Feed & Campus Map" },
      {
        name: "description",
        content: "Get anonymous secrets, reply privately, post to the Vibe Feed and explore your campus radar map on VYZUN.",
      },
      { property: "og:title", content: "VYZUN Secrets — Anonymous Inbox, Vibe Feed & Campus Map" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "Anonymous secrets that burn in 24 hours, the Vibe Feed and a live campus radar.",
      },
    ],
  }),
  component: SecretsPage,
});

function SecretsPage() {
  const { state, update } = useVyzun();
  const { to, tab: initialTab } = Route.useSearch();
  const { session } = useVyzunSession();
  const queryClient = useQueryClient();
  const moderation = useServerFn(moderateMessage);
  const [posting, setPosting] = useState(false);
  const [framingImage, setFramingImage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const vibeFeedQuery = useQuery({
    queryKey: ["vibe-feed"],
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vibe_feed")
        .select("id,author_id,body,image_url,is_anonymous,created_at")
        .neq("moderation_state", "removed")
        .order("created_at", { ascending: false })
        .limit(40);
      if (error) throw error;
      const rows = data ?? [];
      const authorIds = [...new Set(rows.filter((r) => !r.is_anonymous).map((r) => r.author_id))];
      const { data: profiles } = authorIds.length
        ? await supabase.from("profiles").select("id,username").in("id", authorIds)
        : { data: [] as { id: string; username: string }[] };
      const byId = new Map((profiles ?? []).map((p) => [p.id, p.username]));
      return rows.map((r) => ({
        id: r.id,
        author: r.is_anonymous ? "anon" : (byId.get(r.author_id) ?? "creator"),
        anonymous: r.is_anonymous,
        body: r.body,
        image: r.image_url,
        createdAt: new Date(r.created_at).getTime(),
        reactions: { vibe: 0, curious: 0, savage: 0, lol: 0 },
        mine: null as ReactionKey | null,
      }));
    },
  });
  // Secrets auto-expire 24h after arrival (enforced by the database); refresh each minute so expired ones drop off.
  const inbox = useQuery({ queryKey: ["secret-inbox", session?.user.id], enabled: !!session, refetchInterval: 60_000, queryFn: async () => {
    const { data, error } = await supabase.from("secret_messages").select("id,body,hint,created_at").eq("recipient_id", session?.user.id ?? "").eq("is_hidden", false).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    return (data ?? []).map(m => ({ id: m.id, body: m.body, hint: m.hint, createdAt: new Date(m.created_at).getTime() }));
  } });
  const messages = session ? (inbox.data ?? []) : state.secrets;
  async function removeSecret(id: string) {
    if (session) { const { error } = await supabase.from("secret_messages").update({ is_hidden: true }).eq("id", id); if (error) { setMediaError("Could not hide this message."); return; } await inbox.refetch(); }
    else update(s => ({ secrets: s.secrets.filter(x => x.id !== id) }));
  }
  async function replySecret(id: string, text: string) {
    if (!session) { setMediaError("Sign in to send a private reply."); return; }
    if (containsBlockedWords(text)) { setMediaError(BLOCKED_WORDS_MESSAGE); return; }
    try { const safe = await moderation({ data: { body: text } }); if (!safe.allowed) { setMediaError("Please keep replies kind."); return; }
      const { error } = await supabase.from("secret_replies").insert({ message_id: id, author_id: session.user.id, body: text });
      setMediaError(error ? (safetyErrorMessage(error) ?? "Could not send reply.") : "Private reply sent.");
    } catch { setMediaError("Safety checks are unavailable. Reply was not sent."); }
  }
  const [tab, setTab] = useState<"inbox" | "feed" | "map">(initialTab ?? "inbox");
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);
  const [draft, setDraft] = useState("");
  const [anon, setAnon] = useState(true);
  const [paid, setPaid] = useState<PaidAction | null>(null);
  const [image, setImage] = useState<{ blob: Blob; previewUrl: string } | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (framingImage?.startsWith("blob:")) URL.revokeObjectURL(framingImage);
  }, [framingImage]);
  useEffect(() => () => {
    if (image?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(image.previewUrl);
  }, [image]);

  function react(id: string, key: ReactionKey) {
    setCreating(false);
    update((s) => ({
      feed: s.feed.map((p) => {
        if (p.id !== id) return p;
        const reactions = { ...p.reactions };
        if (p.mine) reactions[p.mine] = Math.max(0, reactions[p.mine] - 1);
        if (p.mine === key) return { ...p, reactions, mine: null };
        reactions[key] += 1;
        return { ...p, reactions, mine: key };
      }),
    }));
  }

  function pickImage(file: File | undefined) {
    setMediaError(null);
    if (!file) return;
    const problem = validateImageFile(file);
    if (problem) {
      setMediaError(problem);
      return;
    }
    setFramingImage(URL.createObjectURL(file));
  }

  async function applyPostFraming(f: MediaFraming) {
    if (!framingImage) return;
    const img = new Image(); img.src = framingImage; await img.decode();
    const canvas = document.createElement("canvas"); canvas.width = 1080; canvas.height = 1080;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const r = framedRect(img.naturalWidth, img.naturalHeight, 1080, 1080, f);
    ctx.fillRect(0, 0, 1080, 1080); ctx.drawImage(img, r.x, r.y, r.width, r.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) { setMediaError("Could not prepare that photo."); return; }
    setImage({ blob, previewUrl: URL.createObjectURL(blob) });
  }

  async function post() {
    const body = sanitizeText(draft, 500);
    if (!body && !image) return;
    if (!session) { setMediaError("Sign in to publish a confession."); return; }
    if (body && containsBlockedWords(body)) { setMediaError(BLOCKED_WORDS_MESSAGE); return; }
    setPosting(true);
    let postId = "";
    let uploadedImageUrl: string | null = null;
    try {
      if (body) {
        const safe = await moderation({ data: { body } });
        if (!safe.allowed) { setMediaError("Bullying or hate speech is prohibited."); return; }
      }
      const id = crypto.randomUUID();
      if (image) {
        const path = `${session.user.id}/posts/${id}.jpg`;
        if (!validateUploadPath(session.user.id, path)) {
          setMediaError("Invalid photo upload path.");
          return;
        }
        const upload = await supabase.storage.from(REEL_MEDIA_BUCKET).upload(path, image.blob, {
          contentType: "image/jpeg",
          cacheControl: "31536000",
          upsert: false,
        });
        if (upload.error) { setMediaError("Photo upload failed. Please try again."); return; }
        const resolved = await resolvePermanentMediaUrl(REEL_MEDIA_BUCKET, path);
        if (!isHttpMediaUrl(resolved)) { setMediaError("Could not publish photo link. Please try again."); return; }
        uploadedImageUrl = resolved;
      }
      const { data: saved, error } = await supabase
        .from("vibe_feed")
        .insert({ id, author_id: session.user.id, body, image_url: uploadedImageUrl, is_anonymous: anon, moderation_state: "clean" })
        .select("id")
        .single();
      if (error || !saved) { setMediaError(safetyErrorMessage(error) ?? "Post could not be published."); return; }
      postId = saved.id;
    }
    catch { setMediaError("Could not publish right now. Please try again."); return; }
    finally { setPosting(false); }
    const createdPost = {
      id: postId,
      author: anon ? "anon" : state.profile.username,
      anonymous: anon,
      body,
      image: uploadedImageUrl,
      createdAt: Date.now(),
      reactions: { vibe: 0, curious: 0, savage: 0, lol: 0 },
      mine: null as ReactionKey | null,
    };
    update((s) => ({
      feed: [createdPost, ...s.feed.filter((p) => p.id !== postId)],
    }));
    invalidateLocalCache("vibe-feed");
    queryClient.setQueryData<typeof createdPost[]>(["vibe-feed"], (prev) => [createdPost, ...(prev ?? []).filter((p) => p.id !== postId)]);
    setDraft("");
    setImage(null);
    setMediaError(null);
    setCreating(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  const mergedFeed = (() => {
    const byId = new Map<string, (typeof state.feed)[number]>();
    for (const p of vibeFeedQuery.data ?? []) byId.set(p.id, p);
    for (const p of state.feed) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
  })();


  return (
      <div className="pb-28">
      {framingImage && <MediaFramer url={framingImage} kind="image" aspect={1} onClose={() => setFramingImage(null)} onApply={f => { void applyPostFraming(f); }} />}
      <header className="sticky top-0 z-30 bg-background/75 px-5 py-4">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl font-bold tracking-tight">
            <span aria-hidden>👻 </span>SECRETS
          </h1>
          <div className="flex items-center gap-2">
          <Link to="/messages" aria-label="Open messages" className="bg-gradient-vyzun grid h-11 w-11 place-items-center rounded-xl text-primary-foreground shadow-[var(--glow-neon)]"><MessageCircle className="h-5 w-5" /></Link>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-glass-border bg-background/40 p-1">
          {(
            [
              ["inbox", "Anonymous Inbox"],
              ["feed", "Vibe Feed"],
              ["map", "Campus Map"],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              aria-pressed={tab === t}
              className={cn(
                "rounded-xl py-2 text-xs font-semibold text-muted-foreground transition-colors",
                tab === t && "bg-gradient-vyzun text-primary-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-lg px-5">
        {tab === "inbox" && (
          <section className="space-y-3">
            <SendSecretPanel username={state.profile.username} initialTo={to ?? ""} />
            {inbox.isLoading && session && <p role="status" className="text-sm text-muted-foreground">Loading inbox…</p>}
            {inbox.isError && <p role="alert" className="text-sm text-destructive">Inbox could not be loaded.</p>}
            {messages.length === 0 && !inbox.isLoading && (
              <div className="glass-card p-6 text-center">
                <p className="text-sm text-muted-foreground">No secrets yet. Share your link to get anonymous notes.</p>
              </div>
            )}
            {messages.map((m) => (
              <SecretCard
                key={m.id}
                message={m}
                onPay={setPaid}
                onReply={(text) => void replySecret(m.id, text)}
                onDelete={() => void removeSecret(m.id)}
              />
            ))}
          </section>
        )}

        {tab === "map" && <CampusRadar onPay={setPaid} />}


        {tab === "feed" && (
          <section>
            <div className={creating ? "vz-fullscreen vz-post-creator fixed inset-0 z-[65] flex h-dvh flex-col overflow-y-auto bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" : "glass-card p-4"}>
              {creating && <header className="mb-4 flex items-center gap-3"><Button variant="ghost" size="icon" aria-label="Back" onClick={() => setCreating(false)}><ArrowLeft /></Button><h2 className="font-display text-lg font-semibold">New Post</h2></header>}
              <p className="mb-3 text-xs leading-relaxed text-muted-foreground">🔒 Protected by AI moderation. Bullying or hate speech is strictly prohibited.</p>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="Share a secret, confession or vibe…"
                onFocus={() => setCreating(true)}
                aria-label="New Vibe Feed post"
                className="w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />

              {image && (
                <div className="relative mt-2 overflow-hidden rounded-xl border border-glass-border">
                  <img src={image.previewUrl} alt="Attached photo preview" className="max-h-56 w-full object-cover" />
                  <button
                    onClick={() => {
                      setImage(null);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                    aria-label="Remove photo"
                    className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full border border-glass-border bg-background/80 tap active:tap-active"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              {mediaError && <p className="mt-2 text-xs text-destructive">{mediaError}</p>}

              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => pickImage(e.target.files?.[0])}
              />

              <div className={cn("flex min-w-0 items-center gap-2", creating ? "sticky bottom-0 mt-auto bg-background pt-4" : "mt-2")}>
                <button
                  onClick={() => setAnon((a) => !a)}
                  className={cn(
                    "min-w-0 truncate rounded-full border border-glass-border px-3 py-1.5 text-xs tap active:tap-active",
                    anon && "bg-gradient-vyzun text-primary-foreground",
                  )}
                >
                  {anon ? "Anonymous" : `@${state.profile.username}`}
                </button>
                <button
                  onClick={() => fileRef.current?.click()}
                  aria-label="Attach photo"
                  title="Attach photo"
                  className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-glass-border text-cyan tap active:tap-active"
                >
                  <ImagePlus className="h-5 w-5" />
                </button>
                <button
                  onClick={post}
                  disabled={posting || (!draft.trim() && !image)}
                  className="shrink-0 rounded-full bg-gradient-brand px-6 py-3 text-sm font-semibold text-primary-foreground tap active:tap-active disabled:opacity-50"
                >
                  {posting ? "Checking…" : "Post"}
                </button>
              </div>
            </div>


            <div className="mt-4 space-y-3">
              {mergedFeed.map((p) => (
                <article key={p.id} className="glass-card p-4">
                  <div className="flex items-center justify-between"><p className="text-xs text-muted-foreground">
                    {p.anonymous ? "Anonymous" : `@${p.author}`}
                  </p>{p.anonymous && <MessageSafetyMenu id={p.id} kind="feed" onBlocked={() => update(s => ({ feed: s.feed.filter(x => x.id !== p.id) }))} />}</div>
                  {p.body && <p className="mt-1.5 text-sm">{p.body}</p>}
                  {p.image && (
                    <img
                      src={p.image}
                      alt="Vibe Feed attachment"
                      loading="lazy"
                      className="mt-3 max-h-80 w-full rounded-xl border border-glass-border object-cover"
                    />
                  )}
                  {p.anonymous && <SuspenseReveals onPay={setPaid} />}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {REACTIONS.map((r) => (
                      <button
                        key={r.key}
                        onClick={() => react(p.id, r.key)}
                        aria-label={r.label}
                        className={cn(
                          "flex items-center gap-1 rounded-full border border-glass-border px-2.5 py-1 text-xs tap active:tap-active",
                          p.mine === r.key && "bg-gradient-vyzun text-primary-foreground",
                        )}
                      >
                        <span aria-hidden>{r.emoji}</span>
                        {p.reactions[r.key]}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>
      {mediaError && tab === "inbox" && <p role="status" className="mx-auto max-w-lg px-5 pt-3 text-sm text-muted-foreground">{mediaError}</p>}

      <PaidActionSheet action={paid} onClose={() => setPaid(null)} />
    </div>
  );
}
