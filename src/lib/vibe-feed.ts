import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cursorFilter, FEED_PAGE_SIZE, nextFeedCursor, type FeedCursor } from "@/lib/feed-pagination";
import type { ReactionKey, VibePost } from "@/lib/vyzun-store";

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
      const postIds = rows.map(row => row.id);
      const [{ data: profiles, error: profileError }, totals, mine] = await Promise.all([
        ids.length ? supabase.from("profiles").select("id,username").in("id", ids) : Promise.resolve({ data: [], error: null }),
        postIds.length ? supabase.rpc("feed_reaction_counts", { _post_ids: postIds }) : Promise.resolve({ data: [], error: null }),
        userId && postIds.length ? supabase.from("feed_reactions").select("post_id,reaction").eq("user_id", userId).in("post_id", postIds) : Promise.resolve({ data: [], error: null }),
      ]);
      if (profileError) throw profileError;
      if (totals.error || mine.error) throw totals.error ?? mine.error;
      const authors = new Map((profiles ?? []).map(profile => [profile.id, profile.username]));
      const myReactions = new Map((mine.data ?? []).map(row => [row.post_id, row.reaction]));
      const counts = new Map<string, Record<ReactionKey, number>>();
      for (const row of totals.data ?? []) {
        const reactions = counts.get(row.post_id) ?? { vibe: 0, curious: 0, savage: 0, lol: 0 };
        reactions[row.reaction] = Number(row.total); counts.set(row.post_id, reactions);
      }
      const buckets = [...new Set(rows.flatMap(row => row.media_path && row.media_bucket ? [row.media_bucket] : []))];
      const urls = new Map<string, string>();
      await Promise.all(buckets.map(async bucket => {
        const paths = rows.flatMap(row => row.media_bucket === bucket && row.media_path ? [row.media_path] : []);
        const { data: signed, error: signError } = await supabase.storage.from(bucket).createSignedUrls(paths, 300);
        if (signError) throw signError;
        for (const item of signed ?? []) if (item.path && item.signedUrl) urls.set(`${bucket}/${item.path}`, item.signedUrl);
      }));
      const items = rows.map(row => {
        const media = row.media_path && row.media_bucket ? urls.get(`${row.media_bucket}/${row.media_path}`) ?? null : null;
        return {
          id: row.id, author: row.is_anonymous ? "anon" : authors.get(row.author_id) ?? "creator", anonymous: row.is_anonymous,
          body: row.body, image: row.image_url ? media ?? row.image_url : null, video: row.video_url ? media ?? row.video_url : null,
          createdAt: new Date(row.created_at).getTime(), reactions: counts.get(row.id) ?? { vibe: 0, curious: 0, savage: 0, lol: 0 }, mine: myReactions.get(row.id) ?? null,
        } satisfies VibePost;
      });
      return { items, nextCursor: nextFeedCursor(rows) };
    },
  });
}

export function useVibeFeed(userId?: string) { return useInfiniteQuery(vibeFeedOptions(userId)); }