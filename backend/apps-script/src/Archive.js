/**
 * Knowledge (Archive) connector: KUMPULAN KNOWLEDGE folder + LIST KNOWLEDGE sheet
 * -> POST /api/internal/sync/archives.
 *
 * Follows the Drive SOP: contributors upload a PDF into the folder and add a
 * sheet row (Nama File, Penulis, Kementrian, Kategori; optional Judul,
 * Deskripsi, Tahun, ID File). Each run reads the sheet and the folder, matches
 * every row to its PDF, and sends one observation per PDF whose state changed.
 * The PDF's Drive ID is the document identity. A PDF that was published before
 * but no longer has a matching row (or was deleted) is reported as MISSING.
 *
 * Sequences are max(last + 1, now in microseconds), so they keep increasing
 * even if the stored counter is lost. A failed send is not retried with the
 * same delivery: the next run observes the document again under a new sequence.
 */

var ARCHIVE = {
  PATH: '/api/internal/sync/archives',
  MAX_HASH_BYTES: 45 * 1024 * 1024,
  // Unchanged documents are fully re-checked (sharing, checksum) at least this often.
  RECHECK_MS: 6 * 60 * 60 * 1000,
  CONTROL_CHARS: /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,
  // Sheet header (lower-cased) -> field. Unknown columns are ignored.
  COLUMNS: {
    'nama file': 'fileName', 'penulis': 'authors', 'kementrian': 'ministry', 'kementerian': 'ministry',
    'kategori': 'category', 'judul': 'title', 'deskripsi': 'description', 'tahun': 'year', 'id file': 'fileId',
  },
};

/** Entry point for the time-driven trigger. */
function syncArchive() {
  return kmitsWithLock_('Archive', function () {
    var config = kmitsConfig_();
    if (!config.archiveStreams.length) {
      console.log('Archive: KMITS_ARCHIVE_STREAMS is empty; nothing to sync.');
      return [];
    }
    var deadline = Date.now() + KMITS.TIME_BUDGET_MS;
    var summary = [];
    for (var i = 0; i < config.archiveStreams.length; i++) {
      var stats = archiveSyncStream_(config, config.archiveStreams[i], deadline);
      summary.push(stats);
      console.log('Archive ' + stats.streamId + ': ' + JSON.stringify(stats));
      if (stats.stopped) break;
    }
    return summary;
  });
}

function archiveSyncStream_(config, stream, deadline) {
  var stats = { streamId: stream.streamId, rows: 0, sent: 0, unchanged: 0, failed: 0, skippedRows: 0, stopped: false };
  var listing, rows;
  try {
    listing = archiveListFolder_(stream.folderId);
    rows = archiveReadSheet_(stream.sheetId);
  } catch (error) {
    // Never infer missing documents from an incomplete read.
    var result = archiveSend_(config, stream, {
      metadataFileId: stream.streamId + '-scan', metadataDriveVersion: null, observation: 'SYNC_ERROR',
      diagnostics: 'Folder or sheet read failed: ' + String(error && error.message || error).slice(0, 500),
    });
    stats.failed++;
    stats.stopped = result.kind === 'auth';
    return stats;
  }
  stats.rows = rows.length;
  var matched = archiveMatchRows_(rows, listing);
  stats.skippedRows = matched.skipped.length;
  matched.skipped.forEach(function (line) { console.log('Archive ' + stream.streamId + ': ' + line); });

  // Documents that were known but no longer have a matching row or PDF.
  var filePrefix = 'archive:file:' + stream.streamId + ':';
  var known = kmitsStateKeys_(filePrefix);
  for (var k = 0; k < known.length; k++) {
    var missingId = known[k].slice(filePrefix.length);
    if (matched.documents[missingId]) continue;
    var missing = archiveSend_(config, stream, { metadataFileId: missingId, metadataDriveVersion: null, observation: 'MISSING' });
    if (missing.kind === 'ok' || missing.kind === 'rejected') { kmitsStateDelete_(known[k]); stats.sent++; } else stats.failed++;
    if (missing.kind === 'auth') { stats.stopped = true; return stats; }
  }

  var ids = Object.keys(matched.documents).sort();
  for (var i = 0; i < ids.length; i++) {
    if (Date.now() > deadline) { stats.stopped = true; break; }
    var doc = matched.documents[ids[i]];
    var stateKey = filePrefix + doc.pdf.id;
    var previous = archiveReadState_(stateKey);
    var rowHash = kmitsSha256Text_(JSON.stringify(doc.row));
    if (previous && previous.row === rowHash && previous.v === String(doc.pdf.version) && Date.now() - previous.t < ARCHIVE.RECHECK_MS) {
      stats.unchanged++;
      continue;
    }
    var observation = archiveObserve_(stream, doc, config.ministries);
    var state = { fp: archiveFingerprint_(observation), row: rowHash, v: String(doc.pdf.version), t: Date.now() };
    if (previous && previous.fp === state.fp) {
      kmitsStateSet_(stateKey, JSON.stringify(state));
      stats.unchanged++;
      continue;
    }
    var result = archiveSend_(config, stream, observation);
    if (result.kind === 'ok' || result.kind === 'rejected') {
      kmitsStateSet_(stateKey, JSON.stringify(state));
      stats.sent++;
    } else {
      stats.failed++;
    }
    if (result.kind === 'auth') { stats.stopped = true; break; }
  }
  return stats;
}

function archiveReadState_(key) {
  try { return JSON.parse(kmitsStateGet_(key) || 'null'); } catch (error) { return null; }
}

/** All non-trashed files directly inside the folder, every page. Throws on any page failure. */
function archiveListFolder_(folderId) {
  var files = [];
  var pageToken = null;
  do {
    var options = {
      q: "'" + folderId + "' in parents and trashed = false",
      fields: 'nextPageToken, files(id, name, mimeType, version, size, sha256Checksum)',
      pageSize: 1000, supportsAllDrives: true, includeItemsFromAllDrives: true,
    };
    if (pageToken) options.pageToken = pageToken;
    var page = Drive.Files.list(options);
    files = files.concat(page.files || []);
    pageToken = page.nextPageToken || null;
  } while (pageToken);
  return files;
}

/**
 * Reads LIST KNOWLEDGE: the first sheet, header row = the first row with a
 * "Nama File" cell. Returns one object per data row with a file name; the
 * example row (No = "contoh") is skipped.
 */
function archiveReadSheet_(sheetId) {
  // Drive's CSV export (first tab, displayed values) needs only drive.readonly;
  // SpreadsheetApp.openById would require the full read/write spreadsheets scope.
  var response = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(sheetId) + '/export?mimeType=text%2Fcsv', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) throw new Error('LIST KNOWLEDGE export failed (HTTP ' + response.getResponseCode() + ').');
  var values = archiveParseCsv_(response.getContentText());
  var headerIndex = -1;
  for (var r = 0; r < values.length && headerIndex < 0; r++) {
    if (values[r].some(function (cell) { return archiveKey_(cell) === 'nama file'; })) headerIndex = r;
  }
  if (headerIndex < 0) throw new Error('LIST KNOWLEDGE has no "Nama File" header.');
  var columns = {};
  values[headerIndex].forEach(function (cell, index) {
    var field = ARCHIVE.COLUMNS[archiveKey_(cell)];
    if (field && columns[field] === undefined) columns[field] = index;
  });
  if (columns.fileName === undefined && columns.fileId === undefined) throw new Error('LIST KNOWLEDGE has no "Nama File" column.');
  var rows = [];
  for (var i = headerIndex + 1; i < values.length; i++) {
    var line = values[i];
    if (archiveKey_(line[0]) === 'contoh') continue;
    var row = { line: i + 1 };
    Object.keys(columns).forEach(function (field) { row[field] = archiveClean_(line[columns[field]]); });
    if (row.fileName || row.fileId) rows.push(row);
  }
  return rows;
}

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. */
function archiveParseCsv_(text) {
  var rows = [];
  var row = [];
  var field = '';
  var quoted = false;
  var source = String(text).replace(/^﻿/, '');
  for (var i = 0; i < source.length; i++) {
    var c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += c;
    }
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function archiveKey_(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function archiveClean_(value) {
  return String(value === null || value === undefined ? '' : value).replace(ARCHIVE.CONTROL_CHARS, '').trim();
}

function archiveNameKey_(name) {
  return archiveKey_(name).replace(/\.pdf$/, '');
}

/**
 * Pairs rows with PDFs. Returns { documents: {pdfId: {pdf, row, problem}}, skipped: [log lines] }.
 * A row that matches no PDF is only logged: without a PDF there is no identity to report.
 */
function archiveMatchRows_(rows, listing) {
  var pdfs = listing.filter(function (file) { return file.mimeType === 'application/pdf'; });
  var byId = {};
  var byName = {};
  pdfs.forEach(function (pdf) {
    byId[pdf.id] = pdf;
    var key = archiveNameKey_(pdf.name);
    (byName[key] = byName[key] || []).push(pdf);
  });
  var documents = {};
  var skipped = [];
  rows.forEach(function (row) {
    var pdf = null;
    var problem = '';
    if (row.fileId) {
      var id = (row.fileId.match(/[-\w]{20,}/) || [''])[0];
      pdf = byId[id] || null;
      if (!pdf) { skipped.push('row ' + row.line + ': ID File is not a PDF in the folder.'); return; }
    } else {
      var candidates = byName[archiveNameKey_(row.fileName)] || [];
      if (!candidates.length) { skipped.push('row ' + row.line + ': no PDF named "' + row.fileName + '" in the folder.'); return; }
      pdf = candidates[0];
      if (candidates.length > 1) problem = 'Nama File "' + row.fileName + '" cocok dengan lebih dari satu PDF; isi kolom ID File.';
    }
    if (documents[pdf.id]) {
      documents[pdf.id].problem = 'PDF ini dipakai oleh lebih dari satu baris (baris ' + documents[pdf.id].row.line + ' dan ' + row.line + ').';
      return;
    }
    documents[pdf.id] = { pdf: pdf, row: row, problem: problem };
  });
  return { documents: documents, skipped: skipped };
}

/** The ministryId for the sheet's Kementrian text, matched by name or ID, or ''. */
function archiveMinistryId_(text, ministries) {
  var key = archiveKey_(text);
  for (var i = 0; i < ministries.length; i++) {
    if (archiveKey_(ministries[i].name) === key || archiveKey_(ministries[i].ministryId) === key) return ministries[i].ministryId;
  }
  return '';
}

/** Validates a row with the backend's metadata rules. Returns { metadata } or { error }. */
function archiveRowMetadata_(row, pdf, ministries) {
  var title = row.title || String(pdf.name || '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  var authors = String(row.authors || '').split(/[,;\n]+/).map(function (name) { return name.trim(); }).filter(String);
  var ministryId = archiveMinistryId_(row.ministry, ministries);
  if (!authors.length) return { error: 'Kolom Penulis kosong.' };
  if (!row.ministry) return { error: 'Kolom Kementrian kosong.' };
  if (!ministryId) return { error: 'Kementrian "' + row.ministry + '" tidak terdaftar.' };
  if (!title) return { error: 'Judul kosong.' };
  if (title.length > 300) return { error: 'Judul lebih dari 300 karakter.' };
  if (authors.length > 30 || authors.some(function (name) { return name.length > 200; })) return { error: 'Penulis maksimal 30 nama, masing-masing 200 karakter.' };
  if ((row.category || '').length > 100) return { error: 'Kategori lebih dari 100 karakter.' };
  if ((row.description || '').length > 5000) return { error: 'Deskripsi lebih dari 5000 karakter.' };
  var metadata = { schemaVersion: 1, driveFileId: pdf.id, ministryId: ministryId, title: title, authors: authors };
  if (row.category) metadata.category = row.category;
  if (row.description) metadata.description = row.description;
  if (row.year) {
    if (!/^\d{4}$/.test(row.year) || Number(row.year) < 1900) return { error: 'Tahun harus 4 digit, minimal 1900.' };
    metadata.year = Number(row.year);
  }
  return { metadata: metadata };
}

/** Builds the observation for one matched PDF (without delivery fields). */
function archiveObserve_(stream, document, ministries) {
  var pdf = document.pdf;
  var base = { metadataFileId: pdf.id, metadataDriveVersion: String(pdf.version) };
  var fail = function (kind, reason) {
    return { metadataFileId: base.metadataFileId, metadataDriveVersion: base.metadataDriveVersion, observation: kind, diagnostics: reason };
  };
  if (document.problem) return fail('INVALID', document.problem);
  var parsed = archiveRowMetadata_(document.row, pdf, ministries);
  if (parsed.error) return fail('INVALID', 'Baris ' + document.row.line + ': ' + parsed.error);

  var sha256 = String(pdf.sha256Checksum || '');
  if (!/^[0-9a-f]{64}$/i.test(sha256)) {
    if (Number(pdf.size) > ARCHIVE.MAX_HASH_BYTES) return fail('UNAVAILABLE', 'Drive has no checksum for this PDF and it is too large to hash.');
    try {
      sha256 = kmitsSha256Bytes_(DriveApp.getFileById(pdf.id).getBlob().getBytes());
    } catch (error) {
      return fail('UNAVAILABLE', 'The PDF could not be read to compute its checksum.');
    }
  }
  var observedPdf = {
    driveFileId: pdf.id, folderId: stream.folderId, mimeType: 'application/pdf',
    sha256: sha256.toLowerCase(), publicReadable: archiveIsPublic_(pdf.id),
  };
  var size = Number(pdf.size);
  if (size >= 1 && size <= Number.MAX_SAFE_INTEGER && Math.floor(size) === size) observedPdf.size = size;
  var name = archiveClean_(pdf.name);
  if (name && name.length <= 300) observedPdf.name = name;
  return {
    metadataFileId: base.metadataFileId, metadataDriveVersion: base.metadataDriveVersion,
    observation: 'VALID', metadata: parsed.metadata, pdf: observedPdf,
  };
}

/** True when anyone (or anyone with the link) can view the file without signing in. */
function archiveIsPublic_(fileId) {
  try {
    var file = DriveApp.getFileById(fileId);
    var access = file.getSharingAccess();
    var permission = file.getSharingPermission();
    return (access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK) &&
      permission !== DriveApp.Permission.NONE;
  } catch (error) {
    return false;
  }
}

/** A stable hash of everything the backend would see, used to skip unchanged documents. */
function archiveFingerprint_(observation) {
  return kmitsSha256Text_(JSON.stringify([
    observation.observation, observation.metadataDriveVersion, observation.metadata || null,
    observation.pdf || null, observation.diagnostics || '',
  ]));
}

/** Adds delivery fields, POSTs one observation and logs the outcome. */
function archiveSend_(config, stream, observation) {
  var sequence = archiveNextSequence_(stream.streamId);
  var body = {
    protocolVersion: KMITS.PROTOCOL_VERSION, streamId: stream.streamId,
    deliveryId: 'd-' + sequence, scanSequence: sequence,
    metadataFileId: observation.metadataFileId, metadataDriveVersion: observation.metadataDriveVersion,
    observation: observation.observation, sourceCheckedAt: new Date().toISOString(), folderId: stream.folderId,
  };
  if (observation.diagnostics) body.diagnostics = String(observation.diagnostics).slice(0, 2000);
  if (observation.observation === 'VALID') { body.metadata = observation.metadata; body.pdf = observation.pdf; }
  var result = kmitsPost_(config, ARCHIVE.PATH, body);
  var outcome = result.kind === 'ok' && result.body && result.body.data ? result.body.data.outcome : kmitsDescribe_(result);
  console.log('Archive ' + stream.streamId + ' ' + observation.metadataFileId + ' ' + observation.observation + ' -> ' + outcome +
    (observation.diagnostics ? ' (' + observation.diagnostics + ')' : ''));
  return result;
}

function archiveNextSequence_(streamId) {
  var key = 'archive:seq:' + streamId;
  var last = Number(kmitsStateGet_(key) || 0);
  var next = Math.max(last + 1, Date.now() * 1000);
  kmitsStateSet_(key, String(next));
  return String(next);
}
