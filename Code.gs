/**
 * Google Drive folder → webhook (Make, n8n, or another JSON receiver).
 * Configure the two values below, then schedule checkForNewFiles using
 * Apps Script → Triggers → Add Trigger. See README.md for setup.
 *
 * Adapted from hugoassuncao's Make Community example:
 * https://community.make.com/t/trigger-webhook-on-new-file-upload-on-google-drive/30600
 */
const folderId = 'YOUR_FOLDER_ID';
const webhookUrl = 'https://example.com/your-webhook';

const cache = CacheService.getScriptCache();

function isRecentlyCreated(file) {
  if (!file) return false;
  const now = new Date();
  const threshold = 5 * 60 * 1000; // Last modified within five minutes.
  return now - file.getLastUpdated() < threshold;
}

function checkForNewFiles() {
  const folder = DriveApp.getFolderById(folderId);
  const files = folder.getFiles();
  let newFilesFound = false;

  while (files.hasNext()) {
    const file = files.next();
    const fileId = file.getId();

    if (!cache.get(fileId)) {
      if (isRecentlyCreated(file)) {
        const payload = {
          fileId: fileId,
          fileName: file.getName(),
          fileUrl: file.getUrl(),
          mimeType: file.getBlob().getContentType(),
          createdTime: file.getDateCreated(),
          lastModified: file.getLastUpdated(),
        };
        UrlFetchApp.fetch(webhookUrl, {
          method: 'post',
          contentType: 'application/json',
          payload: JSON.stringify(payload),
        });
        cache.put(fileId, 'processed', 60 * 60); // Request one hour of caching.
        console.log(`New file found: ${fileId}`);
        newFilesFound = true;
      }
    } else {
      console.log(`File ${fileId} already processed`);
    }
  }

  if (!newFilesFound) {
    console.log('No new files found');
  }
}
