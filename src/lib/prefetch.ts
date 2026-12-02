import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PROFILE_FIELDS, type VyzunProfile } from "@/hooks/use-vyzun-session";
import { publicProfileKey } from "@/lib/social";
import { signMedia, type ReelCategory } from "@/lib/reel-feed";

const REEL_FIELDS =
  "id,creator_id,caption,hashtags,video_url,thumbnail_url,video_path,cover_path,audio_label,views_count,category,duration_seconds";

const warmedVideoUrls = new Set<string>();

/** Predictive prefetch of a user profile on pointer down so navigation feels 0ms. */
export function prefetchProfile(queryClient: QueryClient, username?: string | null): void {
  if (!username) return;
  const clean = username.replace(/[%_]/g, "");
  if (!clean) return;
  void queryClient.prefetchQuery({
    queryKey: publicProfileKey(clean),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select(PROFILE_FIELDS)
        .ilike("username", clean)
        .maybeSingle();
      if (error) throw error;
      return (data as VyzunProfile | null) ?? null;
    },
  });
}

/** Predictive prefetch of a direct chat thread's latest messages on pointer down. */
export function prefetchChatThread(queryClient: QueryClient, chatId?: string | null): void {
  if (!chatId) return;
  void queryClient.prefetchQuery({
    queryKey: ["chat-messages", chatId],
    staleTime: 10_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("chat_messages")
        .select("id,body,sender_id,created_at,reply_to")
        .eq("chat_id", chatId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .limit(80);
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Predictive prefetch of a Reel category feed on pointer down. */
export function prefetchReelFeed(
  queryClient: QueryClient,
  category: ReelCategory,
  userId?: string,
): void {
  if (category === "Vibe With" && !userId) return;
  void queryClient.prefetchQuery({
    queryKey: ["reel-feed", category, userId, false, undefined],
    staleTime: 30_000,
    queryFn: async () => {
      let query = supabase
        .from("reels")
        .select(REEL_FIELDS)
        .eq("is_published", true)
        .eq("moderation_state", "approved");
      if (category === "Comedy") query = query.eq("category", "comedy");
      if (category === "Vibe With" && userId) {
        const { data, error } = await supabase
          .from("social_connections")
          .select("following_id")
          .eq("follower_id", userId);
        if (error) throw error;
        if (!data?.length) return [];
        query = query.in("creator_id", data.map((r) => r.following_id));
      }
      const { data, error } = await query
        .order(category === "Trending" ? "views_count" : "created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      const rows = await signMedia(data ?? []);
      const ids = [...new Set(rows.map((r) => r.creator_id))];
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("id,username,bio,avatar_url,is_verified").in("id", ids)
        : { data: [] };
      return rows
        .filter((r) => r.video_url)
        .map((r) => ({ ...r, creator: profiles?.find((p) => p.id === r.creator_id) }));
    },
  });
}

/**
 * Warms the browser HTTP cache for the next 2 video streams using HTTP Range Requests
 * (first 512KB chunk) for sub-100ms start times without loading whole videos into JS RAM.
 */
export function prefetchNextVideos(urls: (string | null | undefined)[]): void {
  if (typeof window === "undefined") return;
  for (const url of urls.slice(0, 2)) {
    if (!url || warmedVideoUrls.has(url)) continue;
    warmedVideoUrls.add(url);
    if (warmedVideoUrls.size > 40) {
      const first = warmedVideoUrls.values().next().value;
      if (first) warmedVideoUrls.delete(first);
    }
    void fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-524287" },
      mode: "cors",
      credentials: "omit",
    }).catch(() => {
      warmedVideoUrls.delete(url);
    });
  }
}