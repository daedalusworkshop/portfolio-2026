// Google Doc backup for the class poem.
// 1. Make a new Google Doc. 2. Extensions > Apps Script. 3. Paste this whole file, save.
// 4. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone.
// 5. Copy the web app URL into the control panel's "Google Doc backup" box and press Save.
function doPost(e) {
  var d = {};
  try { d = JSON.parse(e.postData.contents); } catch (err) { d = { text: String(e.postData && e.postData.contents || '') }; }
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var cache = CacheService.getDocumentCache();
    if (d.id && cache.get('seen-' + d.id)) return ContentService.createTextOutput('dup');
    var body = DocumentApp.getActiveDocument().getBody();
    var when = d.time ? Utilities.formatDate(new Date(d.time), Session.getScriptTimeZone(), 'h:mm:ss a') : '';
    body.appendParagraph(when + ' · ' + (d.who || '?') + ' · ' + (d.kind || '') + ':').setBold(true);
    body.appendParagraph(String(d.text || '')).setBold(false);
    if (d.id) cache.put('seen-' + d.id, '1', 21600);
  } finally { lock.releaseLock(); }
  return ContentService.createTextOutput('ok');
}
