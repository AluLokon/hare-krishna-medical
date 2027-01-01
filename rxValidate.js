// rxValidate.js — server-side check of an uploaded prescription (data URL)
// Checks the real file bytes, not just the text in front of the data. Never changes the file.
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;   // browser compresses to ~300 KB; this is a safety limit
const MAX_PDF_BYTES   = 3 * 1024 * 1024;

const MAGIC = {
  'image/jpeg':      (b) => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
  'image/png':       (b) => b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG',
  'image/webp':      (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  'application/pdf': (b) => b.toString('latin1', 0, 4) === '%PDF'
};

function validatePrescription(dataUrl) {
  const bad = (error) => ({ ok: false, error });

  if (typeof dataUrl !== 'string') return bad('Invalid prescription. Please upload a JPG, PNG, WebP image or a PDF.');

  const comma = dataUrl.indexOf(',');
  if (comma < 0 || comma > 60) return bad('Invalid prescription format. Please upload a JPG, PNG, WebP image or a PDF.');

  const m = /^data:([a-z]+\/[a-z]+);base64$/.exec(dataUrl.slice(0, comma));
  if (!m || !MAGIC[m[1]]) return bad('Unsupported prescription file. Please upload a JPG, PNG, WebP image or a PDF.');
  const mime = m[1];
  const limit = mime === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;

  const body = dataUrl.slice(comma + 1);
  if (body.length > Math.ceil(limit * 4 / 3) + 8) {
    return bad(`Prescription file is too large (maximum ${mime === 'application/pdf' ? '3' : '2'} MB). Please upload a smaller photo.`);
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body)) return bad('Prescription file is damaged. Please upload it again.');

  const bytes = Buffer.from(body, 'base64');
  if (bytes.length < 16) return bad('Prescription file is empty or damaged. Please upload it again.');
  if (bytes.length > limit) return bad('Prescription file is too large. Please upload a smaller photo.');
  if (!MAGIC[mime](bytes)) return bad('The prescription file does not match its type. Please upload a real JPG, PNG, WebP image or PDF.');

  // Reject cut-off / damaged files (they must end properly)
  const tail = bytes.subarray(Math.max(0, bytes.length - 1024));
  const complete =
    mime === 'image/jpeg' ? tail.includes(Buffer.from([0xFF, 0xD9])) :
    mime === 'image/png'  ? tail.includes(Buffer.from('IEND')) :
    mime === 'application/pdf' ? tail.includes(Buffer.from('%%EOF')) :
    bytes.readUInt32LE(4) + 8 <= bytes.length;                               // webp: RIFF length
  if (!complete) return bad('The prescription file looks incomplete or damaged. Please upload it again.');

  return { ok: true, mime, size: bytes.length };
}

module.exports = { validatePrescription, MAX_IMAGE_BYTES, MAX_PDF_BYTES };
