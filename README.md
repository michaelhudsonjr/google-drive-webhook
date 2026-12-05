# Google Drive Webhook

Use a file upload in a specific Google Drive folder to start a Make or n8n workflow. Google Apps Script checks the folder on a schedule and sends file metadata as a JSON POST to your webhook URL when it finds an eligible file.

The purpose is to start the downstream workflow when a file is uploaded. Detection uses a recent last-modified timestamp, so edits can qualify too. This follows the original community approach and does not promise upload-only detection.

## How it works

```mermaid
flowchart LR
  A[Apps Script time trigger] --> B[Check the selected Drive folder]
  B --> C[Recent file not in cache]
  C --> D[POST file metadata to webhook URL]
  D --> E[Make or n8n workflow]
```

The trigger is configured in the Apps Script interface. `Code.gs` only checks the folder, sends the payload, and temporarily caches processed file IDs.

## Setup

1. Create a standalone project at [script.google.com](https://script.google.com/) and paste [Code.gs](Code.gs) into the editor.
2. Replace `YOUR_FOLDER_ID` with the folder ID from its Drive URL (the part after `/folders/`). Replace `https://example.com/your-webhook` with the HTTPS webhook URL from Make, n8n, or another receiver. Use the endpoint URL that your receiver provides for the mode you are testing or running.
3. Save the script. Select `checkForNewFiles` in the function dropdown and click **Run** to authorize Drive access and external requests. Review the permissions for your own project before granting access; Google may show an unverified-app warning for a personal project. A manual run can send real requests for recent files already in the folder.
4. Open **Triggers** (the clock icon) and click **Add Trigger**. Use:

   | Setting | Value |
   | --- | --- |
   | Function | `checkForNewFiles` |
   | Deployment | `Head` |
   | Event source | `Time-driven` |
   | Time-based trigger type | `Minutes timer` |
   | Minute interval | `Every minute` |

5. Save. Keep one trigger for this function. If it is already configured as above, keep it; no setup function needs to be run. To stop scheduled checks, delete that trigger in the interface.
6. Put the receiver into listening mode or enable its workflow as appropriate. Upload a test file directly into the selected folder and confirm its metadata arrives. Use **Executions** to inspect scheduled runs and errors.

No web app deployment or separate server is needed. This script uses the built-in `DriveApp` service, so you do not need to add the advanced Drive API service from the inspiration post. The optional [appsscript.json](appsscript.json) records the V8 runtime and Drive read-only/external-request scopes; the standard editor setup can infer permissions from the code.

## Payload

The script sends `Content-Type: application/json` with these fields:

```json
{
  "fileId": "EXAMPLE_FILE_ID",
  "fileName": "Example journal entry.txt",
  "fileUrl": "https://drive.google.com/file/d/EXAMPLE_FILE_ID/view",
  "mimeType": "text/plain",
  "createdTime": "2026-12-05T12:00:00.000Z",
  "lastModified": "2026-12-05T12:00:00.000Z"
}
```

Make and n8n can use these fields in subsequent workflow steps. File contents are not sent, and the webhook does not grant access to private files; the receiver needs its own authorized Drive connection if it needs to download them.

## Behavior and limits

- **Scheduled checks:** Apps Script polls the folder every minute. This moves the recurring check to Google; the receiver workflow starts on a webhook request. It is not an instant Drive upload subscription.
- **Five-minute window:** `isRecentlyCreated` uses `getLastUpdated()`, despite its historical name. Files modified less than five minutes ago qualify, including files already present at first run. Change `threshold` to adjust the window. An edit to an uncached file can also trigger a request.
- **Per-file cache:** A successful request caches the file ID with a requested one-hour lifetime. Edits to that file are skipped while the cache entry exists. Google can evict cache entries early, so duplicates are possible. This is not a persistent delivery ledger.
- **Folder scope:** Only files directly in the selected folder are checked. Subfolders and deletions are not monitored. Moving an older file into the folder may not change its modification time, so that is not reliably detected.
- **Failures and missed files:** A failed fetch stops that execution before caching the failed file. A later scheduled run may retry it while it remains within the window. Outages longer than the window can miss files. This is a small personal-workflow script, without a durable queue or exactly-once delivery.
- **Quota limits:** Every check scans the folder. Large folders, content conversion for MIME lookup, and high request volumes can hit Apps Script limits. Monitor executions and quotas for your account.

If you previously installed the earlier repository version, replace `Code.gs`, configure the two constants, and keep one `checkForNewFiles` trigger. Existing Script Properties from that version are no longer used. The script no longer includes `main`, `startMonitoring`, or `stopMonitoring`.

## Project background and attribution

Adapted from [hugoassuncao's Make Community post, “Trigger webhook on new file upload on Google Drive”](https://community.make.com/t/trigger-webhook-on-new-file-upload-on-google-drive/30600), published March 15, 2024.

Michael Hudson Jr.'s journal-workflow adaptation expands the original file-ID-only payload with the file name, URL, MIME type, and creation/modification timestamps, and uses a five-minute window. This repository packages that adaptation for reuse, uses placeholder configuration, and documents trigger setup through the Apps Script interface. The underlying polling and cache approach comes from the community example.

## Public examples and private configuration

Only commit placeholder folder IDs and webhook URLs. Your configured Apps Script copy contains your real values, so review it before sharing source or screenshots. Replace any active webhook URL that has already been exposed. Use fictional metadata for public demonstrations.

## Verification

Run `npm test` with Node.js 22 or later. No dependencies are required. Tests mock Drive, cache, and webhook requests; they verify the five-minute selection window, metadata payload, per-file caching, and fetch failure behavior without contacting Google or your receiver. A live end-to-end check in your account is still required.

## References

- [Installable triggers and manual setup](https://developers.google.com/apps-script/guides/triggers/installable)
- [Built-in DriveApp service](https://developers.google.com/apps-script/reference/drive/drive-app)
- [Cache persistence limitations](https://developers.google.com/apps-script/reference/cache/cache-service)
- [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)

## License

See [LICENSE](LICENSE). The community source is credited above; no exclusive authorship of that source is claimed.
