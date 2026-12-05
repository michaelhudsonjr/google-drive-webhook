# Google Drive Webhook

Send metadata about recently created or updated Google Drive files to an HTTPS webhook using Google Apps Script. Connect a small Drive folder to Make or another automation service without running your own server.

Originally built for a journal workflow: a file in Drive becomes the starting point for a downstream automation. This public version separates private configuration from source code and adds delivery tracking, error handling, and repeat-safe trigger setup.

```mermaid
flowchart LR
  A[Google Drive folder] --> B[Apps Script polls every minute]
  B --> C{Recently modified and not delivered?}
  C -->|Yes| D[POST JSON to webhook]
  D --> E[Record delivery after HTTP 2xx]
  D --> F[Make or another receiver]
```

## Quick start

Use a new standalone Apps Script project and a test folder first. You need a Google account with access to that folder and an HTTPS endpoint that accepts the JSON below. A Make custom webhook can receive it directly; other services may need a payload adapter. No web app deployment is needed.

1. Create a project at [Google Apps Script](https://script.google.com/) and paste [Code.gs](Code.gs) into its `Code.gs` file.
2. In **Project Settings**, enable **Show "appsscript.json" manifest file in editor**. Copy [appsscript.json](appsscript.json) into that file. It requests Drive read access, external requests, and permission to manage triggers.
3. In **Project Settings → Script properties**, add these values:

   | Property | Value |
   | --- | --- |
   | `FOLDER_ID` | The ID after `/folders/` in your Drive folder URL |
   | `WEBHOOK_URL` | Your private HTTPS receiver URL |

4. Put the receiver into its listening mode, then create or edit a test file directly in the folder.
5. Select `checkForNewFiles` and click **Run**. Review Google's permission request and authorize your own project. A personal, unverified project may show an unverified-app warning; review the source and requested permissions before continuing. Confirm the receiver got the payload.
6. Run `startMonitoring` once. It installs a trigger that requests a check every minute. Running it again does not add another trigger for your account. `main` is a compatibility alias for this setup step.
7. Run `stopMonitoring` to remove your monitor triggers. It keeps configuration and recent delivery receipts.

Only one account should install the trigger for a project. Triggers run as their creator, and each account can only see/manage its own installed triggers. Copying files here does not change any existing Apps Script project or its triggers.

## Payload

One POST is sent for each eligible file version, using `Content-Type: application/json`:

```json
{
  "eventId": "EXAMPLE_FILE_ID:1796472000000",
  "fileId": "EXAMPLE_FILE_ID",
  "fileName": "Example journal entry.txt",
  "fileUrl": "https://drive.google.com/file/d/EXAMPLE_FILE_ID/view",
  "mimeType": "text/plain",
  "createdTime": "2026-12-05T12:00:00.000Z",
  "lastModified": "2026-12-05T12:00:00.000Z"
}
```

The payload contains metadata, not file contents. Sharing permissions remain under Drive's control; a receiver needs its own authorized access to read a private file. Use `eventId` (file ID plus last-modified timestamp) as a deduplication key at the receiver.

## Detection and delivery behavior

- The default window is **five minutes based on last-modified time**, matching the original script's selection rule. Files already inside that window at first run are eligible too. Edit `SETTINGS.lookbackMinutes` to change it.
- Only files directly inside the selected folder are scanned. Subfolders, deletions, and moves of old files into the folder are not tracked. This is polling, not a Drive change subscription.
- Successful HTTP 2xx responses create persistent Script Property receipts. Each modified version can be delivered once in normal operation. Old receipts are pruned after they leave the window. The original script used a temporary, one-hour per-file cache; this version allows a later edit to generate its own event.
- Non-2xx responses (including redirects) and network failures leave the file eligible for another attempt on the next poll **only while it remains in the window**. Failures for one file do not stop attempts for the others. There is no durable retry queue.
- A script lock prevents overlapping runs of the same project from sending concurrently. Delivery is not exactly once: a receiver may accept a request before a timeout or before receipt storage fails. Deduplicate downstream.
- Downtime longer than the window can miss files. Multiple edits between checks collapse into the latest observed version. A file removed before a check may never be observed.
- Every run scans the entire folder. This is intended for small personal workflows. Large folders and high volumes can exceed execution, fetch, or property quotas; choose a change-feed/queue architecture for those workloads. Increasing the polling interval beyond the lookback window creates gaps.

## Troubleshooting

Open **Executions** in Apps Script to inspect runs. A summary reports delivery/failure counts, and a run with failed files is marked failed. Raw request errors and response bodies are deliberately omitted because they can contain private data.

- **Configuration error:** verify the two Script Properties and use an HTTPS URL.
- **Folder error:** use the folder ID, not the whole URL, and check the trigger creator's access.
- **Delivery failed:** check receiver availability, request logs, and that it returns HTTP 2xx directly. Redirects are not followed. Recreate or edit a test file after fixing the endpoint if the original file has aged out of the window.
- **No payload:** edit a file directly in the folder, then run manually. An unchanged version with a receipt will be skipped.
- **Migrating the original script:** disable its old trigger before enabling this project. This version starts with no receipts and may resend recently modified files.

## Privacy

Keep real webhook URLs and folder IDs in Script Properties. Anyone with editor access to the Apps Script project can access those properties; they are not a secret vault. Only use a receiver you trust with file names, IDs, URLs, and timestamps. Replace any active webhook URL previously exposed in screenshots or shared source before using it for a public demo. Use fictional metadata in public examples.

## Local verification

With Node.js 22 or later, run:

```sh
npm test
```

No npm dependencies are needed. Tests use mocked Google services and never contact Drive or a webhook. They verify selection, version deduplication, retry behavior, locking, configuration, and trigger lifecycle. A live check in your own Google account is still required before relying on the automation.

## References

- [Google Apps Script installable triggers](https://developers.google.com/apps-script/guides/triggers/installable)
- [Properties Service](https://developers.google.com/apps-script/guides/properties)
- [Drive File metadata methods](https://developers.google.com/apps-script/reference/drive/file)
- [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)

## License

[MIT](LICENSE) — Michael Hudson Jr.
