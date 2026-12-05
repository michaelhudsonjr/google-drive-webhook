/**
 * Google Drive Webhook — send recently modified file metadata to an HTTPS endpoint.
 * Set FOLDER_ID and WEBHOOK_URL in Project Settings > Script properties.
 * Run checkForNewFiles to test, then startMonitoring to install the trigger.
 * Designed for a small folder; see README.md for delivery limits.
 */
const SETTINGS = Object.freeze({
  lookbackMinutes: 5,
  intervalMinutes: 1,
  deliveryPrefix: 'DELIVERED:',
});

function checkForNewFiles() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;

  try {
    const properties = PropertiesService.getScriptProperties();
    const config = readConfig_(properties);
    const cutoff = Date.now() - SETTINGS.lookbackMinutes * 60 * 1000;
    const saved = properties.getProperties();
    // Retain only receipts that can still overlap the detection window.
    Object.keys(saved).forEach(function (key) {
      if (key.indexOf(SETTINGS.deliveryPrefix) === 0 && Number(saved[key]) < cutoff) {
        properties.deleteProperty(key);
        delete saved[key];
      }
    });

    const files = DriveApp.getFolderById(config.folderId).getFiles();
    let delivered = 0;
    let failed = 0;
    while (files.hasNext()) {
      const file = files.next();
      try {
        const modified = file.getLastUpdated();
        if (modified.getTime() < cutoff) continue;
        const fileId = file.getId();
        const eventId = fileId + ':' + modified.getTime();
        const receiptKey = SETTINGS.deliveryPrefix + config.folderId + ':' + eventId;
        if (saved[receiptKey]) continue;

        const payload = {
          eventId: eventId,
          fileId: fileId,
          fileName: file.getName(),
          fileUrl: file.getUrl(),
          mimeType: file.getMimeType(),
          createdTime: file.getDateCreated().toISOString(),
          lastModified: modified.toISOString(),
        };
        let response;
        try {
          response = UrlFetchApp.fetch(config.webhookUrl, {
            method: 'post',
            contentType: 'application/json',
            payload: JSON.stringify(payload),
            muteHttpExceptions: true,
            followRedirects: false,
          });
        } catch (error) {
          // Fetch exceptions can contain the private URL; do not log the raw error.
          throw new Error('Webhook request failed. Check connectivity and endpoint configuration.');
        }
        const status = response.getResponseCode();
        if (status < 200 || status >= 300) {
          throw new Error('Webhook returned HTTP ' + status + '.');
        }
        properties.setProperty(receiptKey, String(modified.getTime()));
        saved[receiptKey] = String(modified.getTime());
        delivered++;
      } catch (error) {
        failed++;
        // Keep file metadata, webhook URLs, and response bodies out of logs.
        console.error('A file could not be delivered. It will be retried while inside the lookback window.');
      }
    }
    console.log('Delivered: ' + delivered + '; failed: ' + failed + '.');
    if (failed) throw new Error(failed + ' file(s) failed; see the troubleshooting guide.');
  } finally {
    lock.releaseLock();
  }
}

/** Install one polling trigger for the current user; repeat calls do nothing. */
function startMonitoring() {
  const lock = LockService.getScriptLock();
  lock.waitLock(1000);
  try {
    const config = readConfig_(PropertiesService.getScriptProperties());
    DriveApp.getFolderById(config.folderId).getName(); // Check access before scheduling.
    const exists = ScriptApp.getProjectTriggers().some(function (trigger) {
      return trigger.getHandlerFunction() === 'checkForNewFiles';
    });
    if (!exists) {
      ScriptApp.newTrigger('checkForNewFiles').timeBased()
        .everyMinutes(SETTINGS.intervalMinutes).create();
    }
    console.log('Monitoring enabled for the current user.');
  } finally {
    lock.releaseLock();
  }
}

/** Remove only this monitor's triggers belonging to the current user. */
function stopMonitoring() {
  const lock = LockService.getScriptLock();
  lock.waitLock(1000);
  try {
    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      if (trigger.getHandlerFunction() === 'checkForNewFiles') {
        ScriptApp.deleteTrigger(trigger);
      }
    });
    console.log('Monitoring disabled for the current user.');
  } finally {
    lock.releaseLock();
  }
}

/** Compatibility with the original script's setup entry point. */
function main() {
  startMonitoring();
}

function readConfig_(properties) {
  const folderId = (properties.getProperty('FOLDER_ID') || '').trim();
  const webhookUrl = (properties.getProperty('WEBHOOK_URL') || '').trim();
  if (!folderId || !/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(webhookUrl)) {
    throw new Error('Set FOLDER_ID and a valid HTTPS WEBHOOK_URL in Script properties.');
  }
  return { folderId: folderId, webhookUrl: webhookUrl };
}
