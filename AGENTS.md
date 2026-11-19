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

- ECU data access goes only through src/services/ecuStorageService.ts and binary logic through src/services/ecuProcessingEngine.ts — so a SQLite/native engine can replace them without UI changes.
- Persist byte comparisons as versioned metadata on software records, preserving existing storage keys and historical records; this supports audit without a database replacement.
- Processing requires exactly one UI-defined processing profile per ECU + software (calibration regions, identity regions, checksum rules from a documented source). Checksum rules must reproduce the values stored in the real reference files; the output is always built from the new file (src/services/ecuTransferEngine.ts). Synthetic test results are not evidence for real vehicle files.
- Keep sample timestamps and displayed dates UTC-stable to prevent server/browser hydration differences.
- Identifier extraction (ecuIdentify.ts), comparison (ecuCompare.ts) and compatibility (ecuCompatibility.ts) are separate concerns: comparison is byte-level only; compatibility is a multi-level verdict (compatible/conditional/rejected/unknown) that never treats "unknown" as a pass and never invents hardware/calibration IDs. Re-export new binary logic through ecuProcessingEngine.ts.
- Audit log (db.audit) records upload/analyze/compare/compatibility/reject/rule-*/process-*/download. Reference files live on SoftwareRecord.references with per-file FileStatus and blob key `${recordId}:ref:${refId}`; never auto-merge or auto-trust them.
- Cloud tables are an unconnected, tenant-scoped foundation; keep the current app on its existing local storage until a separate integration request, to preserve current data and behavior.
