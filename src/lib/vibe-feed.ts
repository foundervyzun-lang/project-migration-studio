import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cursorFilter, FEED_PAGE_SIZE, nextFeedCursor, type FeedCursor } from "@/lib/feed-pagination";
import { resolvePermanentMediaUrl } from "@/lib/reel-feed";
import type { VibePost } from "@/lib/vyzun-store";

export type VibePage = { items: VibePost[]; nextCursor: FeedCursor | undefined };
export const vibeFeedKey = (userId?: string) => ["vibe-feed", userId] as const;

export function vibeFeedOptions(userId?: string) {
  return infiniteQueryOptions({
    queryKey: vibeFeedKey(userId), initialPageParam: null as FeedCursor | null,
    staleTime: 60_000, refetchInterval: 4 * 60_000,
    getNextPageParam: (last: VibePage) => last.nextCursor,
    queryFn: async ({ pageParam }): Promise<VibePage> => {
      let query = supabase.from("vibe_feed").select("id,author_id,body,image_url,video_url,media_path,media_bucket,is_anonymous,created_at").neq("moderation_state", "removed");
      if (pageParam) query = query.or(cursorFilter(pageParam));
      const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, FEED_PAGE_SIZE - 1);
      if (error) throw error;
      const rows = data ?? [];
      const ids = [...new Set(rows.filter(row => !row.is_anonymous).map(row => row.author_id))];
      const { data: profiles, error: profileError } = ids.length ? await supabase.from("profiles").select("id,username").in("id", ids) : { data: [], error: null };
      if (profileError) throw profileError;
      const authors = new Map((profiles ?? []).map(profile => [profile.id, profile.username]));
      const items = await Promise.all(rows.map(async row => {
        const media = row.media_path && row.media_bucket ? await resolvePermanentMediaUrl(row.media_bucket, row.media_path) : null;
        return {
          id: row.id, author: row.is_anonymous ? "anon" : authors.get(row.author_id) ?? "creator", anonymous: row.is_anonymous,
          body: row.body, image: row.image_url ? media ?? row.image_url : null, video: row.video_url ? media ?? row.video_url : null,
          createdAt: new Date(row.created_at).getTime(), reactions: { vibe: 0, curious: 0, savage: 0, lol: 0 }, mine: null,
        } satisfies VibePost;
      }));
      return { items, nextCursor: nextFeedCursor(rows) };
    },
  });
}

export function useVibeFeed(userId?: string) { return useInfiniteQuery(vibeFeedOptions(userId)); }