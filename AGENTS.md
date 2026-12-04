<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules
- Schema lives in drizzle/migrations, applied through Lovable's migration tool; why: the source Vyzun project used this layout and Cloud records migrations there.
- Storage buckets `avatars` and `reel-media` are private and read via signed URLs; why: workspace policy blocks public buckets.
- New raw Reel files use private `reels` and image files use private `posts`; persist bucket/path pairs and refresh signed read links, because expiring URLs are not durable media identifiers.
- Reels and Vibe Feed use ten-row descending `(created_at,id)` keyset pages and prefetch at item seven; offset scans become slower and unstable during concurrent inserts.
- Mount feed videos only for the active item and its two neighbors; release source/decoder on unmount to bound mobile media memory.
- Do not persist private messages or infinite feed pages to browser-wide caches; sessions and media permissions must not leak across accounts.
- Anonymous secrets expose column-limited reads, and private chat creation/membership writes use only the authorized direct-chat RPC; row ownership alone must not reveal sender identities or admit strangers.
- Raw video imports must decode a frame before upload and must not transcode; report unsupported formats instead of leaving a black player.
- Files over 6 MiB use signed-token TUS uploads in 6 MiB chunks; smaller files use direct signed PUT, avoiding whole-file memory copies and app-server transfer.
