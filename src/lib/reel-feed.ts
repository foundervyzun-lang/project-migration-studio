import { useQuery, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invalidateLocalCache } from "@/lib/local-cache";

export const REEL_CATEGORIES = ["For You", "Vibe With", "Trending", "New", "Comedy"] as const;
export type ReelCategory = typeof REEL_CATEGORIES[number];

const REEL_FIELDS = "id,creator_id,caption,hashtags,video_url,thumbnail_url,video_path,cover_path,audio_label,song_title,artist_name,cover_art,audio_preview_url,views_count,category,duration_seconds";
export const REEL_MEDIA_BUCKET = "reel-media";
const LONG_LIVED_MEDIA_SEC = 60 * 60 * 24 * 365 * 10; // 10 years

/** Strictly validates a permanent HTTP(S) CDN media URL (never temporary blob: or data: URLs). */
export function isHttpMediaUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

/** Resolves an immediately playable HTTPS CDN URL for a newly uploaded storage object. */
export async function resolvePermanentMediaUrl(bucket: string, path: string): Promise<string | null> {
  const signed = await supabase.storage.from(bucket).createSignedUrl(path, LONG_LIVED_MEDIA_SEC);
  if (!signed.error && isHttpMediaUrl(signed.data?.signedUrl)) {
    return signed.data.signedUrl;
  }
  const pub = supabase.storage.from(bucket).getPublicUrl(path);
  return isHttpMediaUrl(pub.data?.publicUrl) ? pub.data.publicUrl : null;
}

export type FeedReelItem = {
  id: string;
  creator_id: string;
  caption: string;
  hashtags: string[];
  video_url: string | null;
  thumbnail_url: string | null;
  video_path: string | null;
  cover_path: string | null;
  audio_label: string | null;
  song_title: string | null;
  artist_name: string | null;
  cover_art: string | null;
  audio_preview_url: string | null;
  views_count: number;
  category: string;
  duration_seconds: number | null;
  creator?: { id?: string; username: string; bio?: string | null; avatar_url: string | null; is_verified: boolean } | undefined;
};

/** Prepends a freshly published Reel into active feed caches and invalidates stale local SWR caches. */
export function prependReelToFeedCache(queryClient: QueryClient, reel: FeedReelItem): void {
  invalidateLocalCache("reel-feed");
  invalidateLocalCache("creator-reels");
  const queries = queryClient.getQueriesData<FeedReelItem[]>({ queryKey: ["reel-feed"] });
  for (const [key, current] of queries) {
    if (!Array.isArray(current)) continue;
    const category = key[1];
    if (category === "Vibe With" || category === "Comedy") continue;
    const next = [reel, ...current.filter((item) => item.id !== reel.id)];
    queryClient.setQueryData(key, next);
  }
  void queryClient.invalidateQueries({ queryKey: ["reel-feed"] });
  void queryClient.invalidateQueries({ queryKey: ["creator-reels"] });
}

/** Uploaded reels live in a private bucket; viewers get short-lived signed links the database allows them to see. */
export async function signMedia<T extends { video_path: string | null; cover_path: string | null; video_url: string | null; thumbnail_url: string | null }>(rows: T[]): Promise<T[]> {
  const paths = [...new Set(rows.flatMap((row) => [
    !isHttpMediaUrl(row.video_url) ? row.video_path : null,
    !isHttpMediaUrl(row.thumbnail_url) ? row.cover_path : null,
  ]).filter((p): p is string => !!p))];
  if (!paths.length) return rows;
  const { data } = await supabase.storage.from(REEL_MEDIA_BUCKET).createSignedUrls(paths, 60 * 60);
  const signed = new Map((data ?? []).filter(item => item.signedUrl && item.path).map(item => [item.path as string, item.signedUrl]));
  return rows.map(row => ({
    ...row,
    video_url: (isHttpMediaUrl(row.video_url) ? row.video_url : null) ?? (row.video_path ? signed.get(row.video_path) ?? null : null),
    thumbnail_url: (isHttpMediaUrl(row.thumbnail_url) ? row.thumbnail_url : null) ?? (row.cover_path ? signed.get(row.cover_path) ?? null : null),
  }));
}

export function useReelFeed(category: ReelCategory, userId?: string, own = false, targetId?: string) {
  return useQuery({ queryKey: ["reel-feed", category, userId, own, targetId], enabled: category !== "Vibe With" || !!userId, retry: 1, staleTime: 30_000,
    queryFn: async () => {
      let query = supabase.from("reels").select(REEL_FIELDS).eq("is_published", true).eq("moderation_state", "approved");
      if (own && userId) query = query.eq("creator_id", userId);
      if (category === "Comedy") query = query.eq("category", "comedy");
      if (category === "Vibe With" && userId) {
        const { data, error } = await supabase.from("social_connections").select("following_id").eq("follower_id", userId);
        if (error) throw error;
        if (!data?.length) return [];
        query = query.in("creator_id", data.map(row => row.following_id));
      }
      const { data, error } = await query.order(category === "Trending" ? "views_count" : "created_at", { ascending: false }).limit(30);
      if (error) throw error;
      let rows = data ?? [];
      if (targetId && !rows.some(row => row.id === targetId)) {
        const { data: target, error: targetError } = await supabase.from("reels").select(REEL_FIELDS).eq("id", targetId).eq("is_published", true).eq("moderation_state", "approved").maybeSingle();
        if (targetError) throw targetError;
        if (target) rows = [target, ...rows];
      }
      rows = await signMedia(rows);
      const ids = [...new Set(rows.map(row => row.creator_id))];
      const { data: profiles, error: profileError } = ids.length ? await supabase.from("profiles").select("id,username,bio,avatar_url,is_verified").in("id", ids) : { data: [], error: null };
      if (profileError) throw profileError;
      return rows.filter(row => row.video_url).map(row => ({ ...row, creator: profiles?.find(profile => profile.id === row.creator_id) }));
    },
  });
}

/** A creator's Reels for their profile grid. Owners also see their own pending Reels. */
export function useCreatorReels(creatorId?: string, own = false) {
  return useQuery({ queryKey: ["creator-reels", creatorId, own], enabled: !!creatorId, staleTime: 30_000,
    queryFn: async () => {
      let query = supabase.from("reels").select(`${REEL_FIELDS},moderation_state`).eq("creator_id", creatorId ?? "");
      if (!own) query = query.eq("is_published", true).eq("moderation_state", "approved");
      const { data, error } = await query.neq("moderation_state", "removed").order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return signMedia(data ?? []);
    },
  });
}
