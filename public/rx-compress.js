// rx-compress.js — compresses prescription photos in the browser before upload.
//
//  • JPG / PNG / WebP photos are resized (max 1800 px) and re-saved as JPEG, aiming for < 300 KB.
//  • Readability comes first: quality never goes below 0.60 and the long side never below 1400 px.
//    If that still is above 300 KB, the readable version is used anyway (never silently dropped).
//  • Images that are already small (<= 300 KB) are sent exactly as they are.
//  • PDFs are sent untouched (max 3 MB).
//  • The file type is checked from the file's real bytes, not from its name.
(function () {
  'use strict';

  var TARGET_BYTES   = 300 * 1024;        // aim for this or smaller
  var MAX_INPUT      = 25 * 1024 * 1024;  // refuse absurdly large originals
  var MAX_PDF        = 3 * 1024 * 1024;   // PDFs are not compressed, so keep them small
  var MAX_IMAGE_SEND = 2 * 1024 * 1024;   // hard limit for what we send (server enforces the same)
  var DIMENSIONS     = [1800, 1600, 1400];              // long side, largest first (1400 = readability floor)
  var QUALITIES      = [0.85, 0.8, 0.75, 0.7, 0.65, 0.6]; // JPEG quality (0.6 = readability floor)

  var cache = new WeakMap(); // File -> Promise<result>, so we compress each file only once

  function userError(msg) { var e = new Error(msg); e.userMessage = msg; return e; }

  function fmt(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function ascii(bytes, from, to) {
    var s = '';
    for (var i = from; i < to && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  // Real file type from the first bytes (never trust the extension)
  function sniff(bytes) {
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
    if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return 'image/png';
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
    if (ascii(bytes, 0, 4) === '%PDF') return 'application/pdf';
    return null;
  }

  // PNG colour type 4 (grey+alpha) or 6 (RGB+alpha) means the picture can have transparent areas
  function pngHasAlpha(bytes) { return bytes.length > 25 && (bytes[25] === 4 || bytes[25] === 6); }

  function readHead(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(new Uint8Array(r.result)); };
      r.onerror = function () { reject(userError('Could not read this file. Please choose it again.')); };
      r.readAsArrayBuffer(file.slice(0, 64));
    });
  }

  // Is the file complete? (a cut-off download / photo has no proper ending)
  function readTail(file) {
    return new Promise(function (resolve) {
      var r = new FileReader();
      r.onload = function () { resolve(new Uint8Array(r.result)); };
      r.onerror = function () { resolve(new Uint8Array(0)); };
      r.readAsArrayBuffer(file.slice(Math.max(0, file.size - 1024)));
    });
  }
  function findSeq(bytes, seq) {
    outer: for (var i = 0; i <= bytes.length - seq.length; i++) {
      for (var j = 0; j < seq.length; j++) if (bytes[i + j] !== seq[j]) continue outer;
      return true;
    }
    return false;
  }
  async function isComplete(file, mime, head) {
    var tail = await readTail(file);
    if (mime === 'image/jpeg') return findSeq(tail, [0xFF, 0xD9]);
    if (mime === 'image/png')  return findSeq(tail, [0x49, 0x45, 0x4E, 0x44]);       // "IEND"
    if (mime === 'application/pdf') return findSeq(tail, [0x25, 0x25, 0x45, 0x4F, 0x46]); // "%%EOF"
    if (mime === 'image/webp') {
      var size = head[4] | (head[5] << 8) | (head[6] << 16) | (head[7] << 24);      // RIFF length (little endian)
      return size + 8 <= file.size;
    }
    return true;
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(userError('Could not read this file. Please choose it again.')); };
      r.readAsDataURL(blob);
    });
  }

  // Decode the image with its camera orientation (EXIF) applied
  function decode(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return decodeWithImg(file); });
    }
    return decodeWithImg(file);
  }
  function decodeWithImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };   // browsers apply EXIF orientation to <img>
      img.onerror = function () { URL.revokeObjectURL(url); reject(userError('This image looks damaged or cannot be opened. Please choose another photo.')); };
      img.src = url;
    });
  }

  function toJpeg(source, width, height, quality) {
    return new Promise(function (resolve, reject) {
      var canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';                 // transparent PNGs get a white background (black text stays readable)
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, width, height);
      canvas.toBlob(function (blob) {
        if (blob && blob.type === 'image/jpeg') resolve(blob);
        else reject(new Error('Your browser could not compress this image.'));
      }, 'image/jpeg', quality);
    });
  }

  async function compressImage(file, mime) {
    var bmp = await decode(file);
    var srcW = bmp.width || bmp.naturalWidth;
    var srcH = bmp.height || bmp.naturalHeight;
    if (!srcW || !srcH) throw userError('This image looks damaged or cannot be opened. Please choose another photo.');

    // Sizes to try, largest first. Never enlarge, and never repeat the same size.
    var longSide = Math.max(srcW, srcH);
    var first = Math.min(longSide, DIMENSIONS[0]);
    var sizes = [first];
    for (var i = 1; i < DIMENSIONS.length; i++) if (DIMENSIONS[i] < first) sizes.push(DIMENSIONS[i]);

    var best = null;
    for (var d = 0; d < sizes.length; d++) {
      var scale = sizes[d] / longSide;
      var w = Math.max(1, Math.round(srcW * scale));
      var h = Math.max(1, Math.round(srcH * scale));
      for (var q = 0; q < QUALITIES.length; q++) {
        var blob = await toJpeg(bmp, w, h, QUALITIES[q]);
        best = blob;                                   // the last one tried is the most compressed (still readable)
        if (blob.size <= TARGET_BYTES) {
          if (bmp.close) bmp.close();
          return blob;
        }
      }
    }
    if (bmp.close) bmp.close();
    return best;
  }

  async function prepare(file) {
    if (!file) throw userError('No file selected.');
    if (file.size === 0) throw userError('This file is empty. Please choose another one.');
    if (file.size > MAX_INPUT) throw userError('This file is too large (over 25 MB). Please choose a smaller photo.');

    var head = await readHead(file);
    var mime = sniff(head);
    var flatten = mime === 'image/png' && pngHasAlpha(head);   // transparent PNG → white background, saved as JPEG
    if (!mime) throw userError('Unsupported file. Please upload a JPG, PNG, WebP image or a PDF.');

    if (!(await isComplete(file, mime, head))) {
      throw userError('This file looks incomplete or damaged. Please choose it again or take a new photo.');
    }

    // PDFs: send exactly as they are
    if (mime === 'application/pdf') {
      if (file.size > MAX_PDF) throw userError('This PDF is too large (' + fmt(file.size) + '). Maximum is 3 MB — please upload a photo of the prescription instead.');
      var pdfUrl = await blobToDataUrl(new Blob([file], { type: 'application/pdf' }));
      return { dataUrl: pdfUrl, mime: mime, originalSize: file.size, finalSize: file.size, compressed: false, isPdf: true };
    }

    // Already small: no re-compression, no quality loss
    if (file.size <= TARGET_BYTES && !flatten) {
      var smallUrl = await blobToDataUrl(new Blob([file], { type: mime }));
      return { dataUrl: smallUrl, mime: mime, originalSize: file.size, finalSize: file.size, compressed: false, isPdf: false };
    }

    var out;
    try {
      out = await compressImage(file, mime);
    } catch (e) {
      if (e && e.userMessage) throw e;
      // Compression failed for a technical reason: fall back to the original if it is a sane size (never drop the image)
      if (file.size <= MAX_IMAGE_SEND) {
        var fallbackUrl = await blobToDataUrl(new Blob([file], { type: mime }));
        return { dataUrl: fallbackUrl, mime: mime, originalSize: file.size, finalSize: file.size, compressed: false, isPdf: false, note: 'Sent without compression.' };
      }
      throw userError('Could not process this image. Please try a different photo.');
    }

    // Never make it bigger than the original
    if (!flatten && out.size >= file.size && file.size <= MAX_IMAGE_SEND) {
      var origUrl = await blobToDataUrl(new Blob([file], { type: mime }));
      return { dataUrl: origUrl, mime: mime, originalSize: file.size, finalSize: file.size, compressed: false, isPdf: false };
    }
    if (out.size > MAX_IMAGE_SEND) {
      throw userError('This image is still too large after compression. Please take a clearer, less detailed photo or use a PDF under 3 MB.');
    }
    var url = await blobToDataUrl(out);
    return { dataUrl: url, mime: 'image/jpeg', originalSize: file.size, finalSize: out.size, compressed: true, isPdf: false };
  }

  // Cached per File object
  function prepareCached(file) {
    var p = cache.get(file);
    if (!p) { p = prepare(file); cache.set(file, p); }
    return p;
  }

  // ───────── Used by script.js when the order is placed ─────────
  window.prepareRxForUpload = function (file) {
    return prepareCached(file).then(function (r) { return r.dataUrl; }).catch(function (e) {
      alert((e && e.userMessage) || 'Could not prepare the prescription. Please choose it again.');
      throw e;
    });
  };

  // ───────── Status message under the file input ─────────
  function statusBox(input) {
    var box = document.getElementById('rxStatus');
    if (!box) {
      box = document.createElement('div');
      box.id = 'rxStatus';
      box.style.cssText = 'font-size:12.5px;font-weight:600;margin:-2px 0 10px;line-height:1.45';
      input.insertAdjacentElement('afterend', box);
    }
    return box;
  }
  function setBox(input, color, bg, html) {
    var box = statusBox(input);
    box.style.cssText = 'font-size:12.5px;font-weight:600;margin:-2px 0 10px;line-height:1.45;padding:8px 10px;border-radius:8px;color:' + color + ';background:' + bg;
    box.innerHTML = html;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  document.addEventListener('change', async function (ev) {
    var input = ev.target;
    if (!input || input.id !== 'prescriptionFile') return;
    var file = input.files && input.files[0];
    if (!file) { var old = document.getElementById('rxStatus'); if (old) old.remove(); return; }

    setBox(input, '#1e3a5f', '#e8f1fb', '<span style="display:inline-block;animation:rxspin 1s linear infinite">⏳</span> Preparing your prescription…');
    if (!document.getElementById('rxSpinCss')) {
      var st = document.createElement('style'); st.id = 'rxSpinCss';
      st.textContent = '@keyframes rxspin{to{transform:rotate(360deg)}}';
      document.head.appendChild(st);
    }

    try {
      var r = await prepareCached(file);
      if (input.files[0] !== file) return;   // user picked another file meanwhile
      var msg;
      if (r.isPdf) msg = '✅ PDF attached (' + fmt(r.finalSize) + ')';
      else if (r.compressed) msg = '✅ Image compressed: ' + fmt(r.originalSize) + ' → <b>' + fmt(r.finalSize) + '</b> · text stays readable';
      else msg = '✅ Image ready (' + fmt(r.finalSize) + ')' + (r.note ? ' · ' + esc(r.note) : ' · already small, not changed');
      var thumb = r.isPdf ? '' :
        '<div style="margin-top:6px"><img alt="Your prescription" src="' + r.dataUrl + '" style="max-width:100%;max-height:150px;border-radius:6px;border:1px solid #cfe9d8"></div>';
      setBox(input, '#0f5132', '#e6f6ec', msg + thumb);
    } catch (e) {
      input.value = '';   // so "please upload your prescription" is enforced
      setBox(input, '#842029', '#fdecea', '❌ ' + esc((e && e.userMessage) || 'Could not use this file. Please try another.'));
    }
  });
})();
