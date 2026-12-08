/**
 * Articles connector: article folders in Drive -> POST /api/internal/sync/articles.
 *
 * Follows SOP ARTIKEL: every subfolder of the articles folder is one article.
 * Its name is the title; it holds one Google Docs file and up to 3 .webp images.
 * The Docs file starts with "Key: value" lines (Penulis, Kementerian, Kategori,
 * Ringkasan; optional Judul, Sampul), then a line "---", then the article.
 * Images are placed with markers such as [gambar: foto.webp] or
 * [gambar: foto.webp | Keterangan].
 *
 * The Docs file is exported to Markdown once (Drive export) and sent as is:
 * the only parsing is splitting the header from the body and turning image
 * markers into ![caption](image:<driveFileId>). Submissions are never public
 * until an admin publishes them. Unchanged folders are not exported again.
 */

var ARTICLES = {
  PATH: '/api/internal/sync/articles',
  FOLDER: 'application/vnd.google-apps.folder',
  DOC: 'application/vnd.google-apps.document',
  CONTROL_CHARS: /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,
  HEADER_KEYS: {
    'penulis': 'authors', 'kementerian': 'ministry', 'kementrian': 'ministry', 'kategori': 'category',
    'ringkasan': 'summary', 'judul': 'title', 'sampul': 'cover',
  },
  // A horizontal rule as Google Docs exports it, or typed dashes (possibly escaped).
  // Docs autocorrects a typed "---" into an em dash, so a line of only em/en
  // dashes (optionally bold, e.g. **—**) counts too.
  SEPARATOR: /^\s*(?:(?:\\?-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|[*_]*\s*[—–][\s—–-]*[*_]*)$/,
  // [gambar: nama.webp] or [gambar: nama.webp | keterangan]; Docs export escapes the brackets.
  MARKER: /\\?\[\s*gambar\s*:\s*([^\]|\\]+?)\s*(?:\|\s*([^\]\\]*?)\s*)?\\?\]/gi,
};

/** Entry point for the time-driven trigger. */
function syncArticles() {
  return kmitsWithLock_('Articles', function () {
    var config = kmitsConfig_();
    if (!config.articlesFolderId) {
      console.log('Articles: KMITS_ARTICLES_FOLDER_ID is empty; nothing to sync.');
      return null;
    }
    var stats = articlesRun_(config, Date.now() + KMITS.TIME_BUDGET_MS);
    console.log('Articles: ' + JSON.stringify(stats));
    return stats;
  });
}

function articlesRun_(config, deadline) {
  var stats = { folders: 0, sent: 0, unchanged: 0, skipped: 0, invalid: 0, done: false, error: '' };
  var folders;
  try {
    folders = articlesList_("'" + config.articlesFolderId + "' in parents and mimeType = '" + ARTICLES.FOLDER + "' and trashed = false",
      'id, name, modifiedTime');
  } catch (error) {
    stats.error = 'Articles folder listing failed: ' + String(error && error.message || error).slice(0, 300);
    return stats;
  }
  stats.folders = folders.length;
  var pending = [];
  for (var i = 0; i < folders.length; i++) {
    if (Date.now() > deadline) break;
    var folder = folders[i];
    var files;
    try {
      files = articlesList_("'" + folder.id + "' in parents and trashed = false",
        'id, name, mimeType, size, modifiedTime, lastModifyingUser(emailAddress)');
    } catch (error) {
      stats.skipped++;
      console.log('Article "' + folder.name + '": listing failed: ' + (error && error.message || error));
      continue;
    }
    var stamp = [folder.modifiedTime].concat(files.map(function (file) { return file.id + '@' + file.modifiedTime; })).sort().join('|');
    var stateKey = 'articles:folder:' + folder.id;
    if (kmitsStateGet_(stateKey) === kmitsSha256Text_(stamp)) { stats.unchanged++; continue; }
    var built = articlesBuild_(folder, files);
    if (built.error) {
      stats.skipped++;
      console.log('Article "' + folder.name + '": ' + built.error);
      continue;
    }
    pending.push({ item: built.item, stateKey: stateKey, stamp: kmitsSha256Text_(stamp) });
  }
  for (var start = 0; start < pending.length; start += config.articlesBatchSize) {
    var batch = pending.slice(start, start + config.articlesBatchSize);
    var result = kmitsPost_(config, ARTICLES.PATH, {
      protocolVersion: KMITS.PROTOCOL_VERSION, folderId: config.articlesFolderId,
      articles: batch.map(function (entry) { return entry.item; }),
    });
    if (result.kind !== 'ok') {
      stats.error = 'Article batch failed: ' + kmitsDescribe_(result);
      return stats; // These folders keep their old stamp, so the next run sends them again.
    }
    stats.sent += batch.length;
    ((result.body && result.body.data && result.body.data.results) || []).forEach(function (item) {
      if (item.outcome === 'invalid' || item.outcome === 'conflict') {
        stats.invalid++;
        console.log('Article ' + (item.articleId || '#' + item.index) + ': ' + item.outcome + (item.reason ? ' (' + item.reason + ')' : ''));
      }
    });
    batch.forEach(function (entry) { kmitsStateSet_(entry.stateKey, entry.stamp); });
  }
  stats.done = true;
  return stats;
}

/** Every file matching a Drive query, all pages. Throws on failure. */
function articlesList_(query, fields) {
  var files = [];
  var pageToken = null;
  do {
    var options = { q: query, fields: 'nextPageToken, files(' + fields + ')', pageSize: 1000, supportsAllDrives: true, includeItemsFromAllDrives: true };
    if (pageToken) options.pageToken = pageToken;
    var page = Drive.Files.list(options);
    files = files.concat(page.files || []);
    pageToken = page.nextPageToken || null;
  } while (pageToken);
  return files;
}

/** The Docs file exported as Markdown (Drive files.export). */
function articlesExportMarkdown_(docId) {
  var response = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(docId) + '/export?mimeType=text%2Fmarkdown', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) throw new Error('Markdown export failed (HTTP ' + response.getResponseCode() + ').');
  return response.getContentText();
}

/** Builds one submission for an article folder, or { error } in Indonesian. */
function articlesBuild_(folder, files) {
  var docs = files.filter(function (file) { return file.mimeType === ARTICLES.DOC; });
  if (!docs.length) return { error: 'belum ada file Google Docs di folder.' };
  if (docs.length > 1) return { error: 'ada lebih dari satu file Google Docs; sisakan satu.' };
  var images = files.filter(function (file) { return file.mimeType === 'image/webp' || /\.webp$/i.test(file.name || ''); });
  var markdown;
  try {
    markdown = articlesExportMarkdown_(docs[0].id);
  } catch (error) {
    return { error: error.message };
  }
  var parsed = articlesParse_(markdown, folder.name, images);
  if (parsed.error) return parsed;
  var times = [folder.modifiedTime].concat(files.map(function (file) { return file.modifiedTime; }))
    .map(function (time) { return new Date(time).getTime(); }).filter(function (time) { return !isNaN(time); });
  var item = { articleId: folder.id, sourceUpdatedAt: new Date(Math.max.apply(null, times)).toISOString(), article: parsed.article };
  var email = String(docs[0].lastModifyingUser && docs[0].lastModifyingUser.emailAddress || '').trim();
  if (email.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(email)) item.editorEmail = email;
  return { item: item };
}

function articlesClean_(value) {
  return String(value === null || value === undefined ? '' : value).replace(ARTICLES.CONTROL_CHARS, '').trim();
}

/** Removes Markdown escapes and emphasis that Docs adds around header text. */
function articlesPlain_(value) {
  return articlesClean_(String(value).replace(/\\(.)/g, '$1').replace(/^[*_\s]+|[*_\s]+$/g, ''));
}

/**
 * Splits the exported Markdown into header fields and body, and resolves image
 * markers against the folder's .webp files. Returns { article } or { error }.
 */
function articlesParse_(markdown, folderName, imageFiles) {
  var text = String(markdown).replace(/^﻿/, '').replace(/\r\n?/g, '\n')
    // Images pasted into the document export as base64 data; SOP images are separate files.
    .replace(/^\s*\[image\d+\]:\s*<?data:image\/[^\n]*$/gim, '')
    .replace(/!\[[^\]\n]*\]\[image\d+\]/gi, '')
    .replace(/!\[[^\]\n]*\]\(data:image\/[^)]*\)/gi, '');
  var lines = text.split('\n');
  var separator = -1;
  for (var i = 0; i < lines.length; i++) {
    if (ARTICLES.SEPARATOR.test(lines[i])) { separator = i; break; }
  }
  if (separator < 0) return { error: 'tidak ada garis pemisah "---" setelah baris Penulis/Kementerian.' };
  var header = {};
  lines.slice(0, separator).forEach(function (line) {
    var plain = articlesPlain_(line);
    if (!plain) return;
    var match = /^([A-Za-z ]+?)\s*:\s*(.*)$/.exec(plain);
    var field = match && ARTICLES.HEADER_KEYS[match[1].toLowerCase().trim()];
    if (field) header[field] = articlesPlain_(match[2]);
  });
  if (!header.authors) return { error: 'baris "Penulis:" kosong atau tidak ada.' };
  if (!header.ministry) return { error: 'baris "Kementerian:" kosong atau tidak ada.' };

  var byName = {};
  imageFiles.forEach(function (file) { byName[String(file.name).toLowerCase()] = file; });
  var missing = '';
  var used = {};
  var body = lines.slice(separator + 1).join('\n').replace(ARTICLES.MARKER, function (all, name, caption) {
    var file = byName[articlesPlain_(name).toLowerCase()];
    if (!file) { missing = missing || articlesPlain_(name); return all; }
    used[file.id] = true;
    return '![' + articlesPlain_(caption || '').replace(/[\[\]]/g, '') + '](image:' + file.id + ')';
  }).replace(/\n{3,}/g, '\n\n').trim();
  if (missing) return { error: 'gambar "' + missing + '" tidak ada di folder (harus .webp, sejajar dengan Gdocs).' };
  if (!body) return { error: 'isi artikel kosong setelah garis "---".' };

  var cover = header.cover ? byName[header.cover.toLowerCase()] : (byName['cover.webp'] ||
    imageFiles.filter(function (file) { return used[file.id]; })[0] || imageFiles[0]);
  if (header.cover && !cover) return { error: 'gambar sampul "' + header.cover + '" tidak ada di folder.' };
  var article = {
    schemaVersion: 1, title: articlesClean_(header.title || folderName), body: body,
    authors: header.authors.split(/[,;]+/).map(articlesClean_).filter(String),
    ministry: header.ministry,
    images: imageFiles.map(function (file) { return { driveFileId: file.id, name: articlesClean_(file.name), mimeType: 'image/webp', size: Number(file.size) || 0 }; }),
    coverImage: cover ? { driveFileId: cover.id, alt: '' } : null,
  };
  if (header.category) article.category = header.category;
  if (header.summary) article.summary = header.summary;
  return { article: article };
}
