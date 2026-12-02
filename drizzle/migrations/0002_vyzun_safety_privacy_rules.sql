CREATE OR REPLACE FUNCTION public.block_secret_sender(_message_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ DECLARE _sender uuid; BEGIN IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF; SELECT sender_id INTO _sender FROM public.secret_messages WHERE id = _message_id AND recipient_id = auth.uid(); IF _sender IS NULL THEN RAISE EXCEPTION 'Sender unavailable'; END IF; INSERT INTO public.user_restrictions(user_id,target_id,kind) VALUES(auth.uid(),_sender,'block') ON CONFLICT(user_id,target_id,kind) DO NOTHING; UPDATE public.secret_messages SET is_hidden = true WHERE recipient_id = auth.uid() AND sender_id = _sender; END; $$;
REVOKE ALL ON FUNCTION public.block_secret_sender(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_secret_sender(uuid) TO authenticated;
REVOKE INSERT ON public.secret_messages FROM authenticated;
GRANT ALL ON public.secret_messages TO service_role;
COMMENT ON FUNCTION public.block_secret_sender(uuid) IS 'Blocks an anonymous sender without returning their identity. Verifies current user owns the message.';
COMMENT ON TABLE public.secret_messages IS 'New messages are written only by server-side moderated delivery; authenticated clients cannot bypass moderation with direct inserts.';

DROP POLICY IF EXISTS "reels public read" ON public.reels;
CREATE POLICY "reels public read" ON public.reels FOR SELECT TO anon, authenticated USING (is_published = true AND moderation_state <> 'removed');
CREATE POLICY "reels owner or staff read" ON public.reels FOR SELECT TO authenticated USING (creator_id = auth.uid() OR public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "vibe feed read" ON public.vibe_feed;
CREATE POLICY "vibe feed public read" ON public.vibe_feed FOR SELECT TO anon, authenticated USING (moderation_state <> 'removed');
CREATE POLICY "vibe feed owner or staff read" ON public.vibe_feed FOR SELECT TO authenticated USING (author_id = auth.uid() OR public.is_staff(auth.uid()));

ALTER TABLE public.reels
  ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','secret_drop','friends')),
  ADD COLUMN tagged_usernames TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN video_path TEXT,
  ADD COLUMN cover_path TEXT;

CREATE OR REPLACE FUNCTION public.guard_reel_moderation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_staff(auth.uid()) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.moderation_state := 'pending';
    NEW.is_sponsored := false;
    NEW.views_count := 0;
    NEW.watch_seconds := 0;
  ELSE
    NEW.moderation_state := OLD.moderation_state;
    NEW.is_sponsored := OLD.is_sponsored;
    NEW.views_count := OLD.views_count;
    NEW.watch_seconds := OLD.watch_seconds;
    NEW.creator_id := OLD.creator_id;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_reel_moderation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER reels_guard_moderation BEFORE INSERT OR UPDATE ON public.reels FOR EACH ROW EXECUTE FUNCTION public.guard_reel_moderation();

DROP POLICY IF EXISTS "reels public read" ON public.reels;
CREATE POLICY "reels public read" ON public.reels FOR SELECT TO anon, authenticated
  USING (is_published = true AND moderation_state <> 'removed' AND visibility = 'public');
CREATE POLICY "reels friends read" ON public.reels FOR SELECT TO authenticated
  USING (is_published = true AND moderation_state <> 'removed' AND visibility = 'friends'
    AND EXISTS (SELECT 1 FROM public.social_connections c WHERE c.follower_id = auth.uid() AND c.following_id = reels.creator_id AND c.state = 'active'));

CREATE POLICY "reel media upload own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'reel-media' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "reel media read own" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'reel-media' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "reel media delete own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'reel-media' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "reel media read published" ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'reel-media' AND EXISTS (
    SELECT 1 FROM public.reels r
    WHERE (r.video_path = storage.objects.name OR r.cover_path = storage.objects.name)
      AND r.is_published = true AND r.moderation_state = 'approved' AND r.visibility = 'public'));
CREATE POLICY "reel media read friends" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'reel-media' AND EXISTS (
    SELECT 1 FROM public.reels r
    JOIN public.social_connections c ON c.following_id = r.creator_id AND c.follower_id = auth.uid() AND c.state = 'active'
    WHERE (r.video_path = storage.objects.name OR r.cover_path = storage.objects.name)
      AND r.is_published = true AND r.moderation_state = 'approved' AND r.visibility = 'friends'));

ALTER POLICY "campaigns own update" ON public.brand_campaigns
  WITH CHECK ((brand_owner_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role));
ALTER POLICY "calls participants update" ON public.calls
  WITH CHECK ((caller_id = auth.uid()) OR (callee_id = auth.uid()));
ALTER POLICY "applications update" ON public.campaign_applications
  WITH CHECK ((creator_id = auth.uid()) OR (EXISTS (SELECT 1 FROM public.brand_campaigns c WHERE c.id = campaign_applications.campaign_id AND c.brand_owner_id = auth.uid())));
ALTER POLICY "messages update own" ON public.chat_messages
  USING (sender_id = auth.uid())
  WITH CHECK ((sender_id = auth.uid()) AND public.is_chat_member(chat_id, auth.uid()));
ALTER POLICY "chats member update" ON public.chats
  WITH CHECK (public.is_chat_member(id, auth.uid()));
ALTER POLICY "challenges own update" ON public.creator_challenges
  WITH CHECK ((created_by = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role));
ALTER POLICY "reels update own" ON public.reels
  WITH CHECK ((creator_id = auth.uid()) OR public.is_staff(auth.uid()));
ALTER POLICY "vibe feed update own" ON public.vibe_feed
  WITH CHECK ((author_id = auth.uid()) OR public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "social read" ON public.social_connections;
CREATE POLICY "social read own" ON public.social_connections
  FOR SELECT TO authenticated
  USING ((follower_id = auth.uid()) OR (following_id = auth.uid()));

DROP POLICY IF EXISTS "reel reactions read" ON public.reel_reactions;
CREATE POLICY "reel reactions read own" ON public.reel_reactions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "feed reactions read" ON public.feed_reactions;
CREATE POLICY "feed reactions read own" ON public.feed_reactions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.reel_like_counts(_reel_ids uuid[])
RETURNS TABLE (reel_id uuid, likes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT rr.reel_id, count(*)::bigint AS likes
  FROM public.reel_reactions rr
  JOIN public.reels r ON r.id = rr.reel_id
  WHERE rr.reel_id = ANY (_reel_ids[1:100])
    AND r.is_published = true
    AND r.moderation_state <> 'removed'
  GROUP BY rr.reel_id
$$;
REVOKE ALL ON FUNCTION public.reel_like_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reel_like_counts(uuid[]) TO anon, authenticated;