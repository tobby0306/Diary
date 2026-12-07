// Lightweight pure-JS JPEG EXIF parser (extracts DateTimeOriginal & GPS lat/lng)
// Used when uploading photos directly from iPhone / local device storage.

function readAscii(view, start, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(start + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readRational(view, offset, littleEndian) {
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  return den ? num / den : 0;
}

function dmsToDecimal(dms, ref) {
  if (!dms || dms.length < 3) return null;
  let dec = dms[0] + dms[1] / 60 + dms[2] / 3600;
  if (ref === 'S' || ref === 'W') dec = -dec;
  return Number.isFinite(dec) ? dec : null;
}

export async function extractExifFromFile(file) {
  const result = { date: null, lat: null, lng: null };
  if (!file || !file.type || !file.type.includes('jpeg')) {
    return result;
  }

  try {
    const buffer = await file.slice(0, 256 * 1024).arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return result;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1 EXIF
        const length = view.getUint16(offset, false);
        if (readAscii(view, offset + 2, 4) !== 'Exif') {
          offset += length;
          continue;
        }
        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0Start = tiffStart + firstIfdOffset;

        let exifIfdOffset = null;
        let gpsIfdOffset = null;

        const entries0 = view.getUint16(ifd0Start, littleEndian);
        for (let i = 0; i < entries0; i++) {
          const entryOffset = ifd0Start + 2 + i * 12;
          const tag = view.getUint16(entryOffset, littleEndian);
          if (tag === 0x8769) {
            exifIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          } else if (tag === 0x8825) {
            gpsIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          } else if (tag === 0x0132 && !result.date) {
            const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
            const rawDate = readAscii(view, valOffset, 19);
            const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(rawDate);
            if (m) result.date = `${m[1]}-${m[2]}-${m[3]}`;
          }
        }

        if (exifIfdOffset && exifIfdOffset + 2 < view.byteLength) {
          const exifCount = view.getUint16(exifIfdOffset, littleEndian);
          for (let i = 0; i < exifCount; i++) {
            const entryOffset = exifIfdOffset + 2 + i * 12;
            const tag = view.getUint16(entryOffset, littleEndian);
            if (tag === 0x9003 || tag === 0x9004) {
              const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
              const rawDate = readAscii(view, valOffset, 19);
              const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(rawDate);
              if (m) {
                result.date = `${m[1]}-${m[2]}-${m[3]}`;
                break;
              }
            }
          }
        }

        if (gpsIfdOffset && gpsIfdOffset + 2 < view.byteLength) {
          let latRef = 'N';
          let lngRef = 'E';
          let latDms = null;
          let lngDms = null;
          const gpsCount = view.getUint16(gpsIfdOffset, littleEndian);
          for (let i = 0; i < gpsCount; i++) {
            const entryOffset = gpsIfdOffset + 2 + i * 12;
            const tag = view.getUint16(entryOffset, littleEndian);
            if (tag === 0x0001) {
              latRef = readAscii(view, entryOffset + 8, 2);
            } else if (tag === 0x0003) {
              lngRef = readAscii(view, entryOffset + 8, 2);
            } else if (tag === 0x0002) {
              const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
              latDms = [
                readRational(view, valOffset, littleEndian),
                readRational(view, valOffset + 8, littleEndian),
                readRational(view, valOffset + 16, littleEndian)
              ];
            } else if (tag === 0x0004) {
              const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
              lngDms = [
                readRational(view, valOffset, littleEndian),
                readRational(view, valOffset + 8, littleEndian),
                readRational(view, valOffset + 16, littleEndian)
              ];
            }
          }
          result.lat = dmsToDecimal(latDms, latRef);
          result.lng = dmsToDecimal(lngDms, lngRef);
        }
        break;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const len = view.getUint16(offset, false);
        offset += len;
      }
    }
  } catch {
    // Ignore malformed EXIF
  }

  return result;
}

export async function reverseGeocode(lat, lng) {
  if (lat == null || lng == null) return '';
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&accept-language=zh-TW`;
    const res = await fetch(url);
    if (!res.ok) return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const data = await res.json();
    const addr = data.address || {};
    const parts = [
      addr.city || addr.county || addr.state || '',
      addr.suburb || addr.town || addr.district || addr.village || '',
      addr.neighbourhood || addr.road || ''
    ].filter(Boolean);
    return parts.slice(0, 2).join(' ') || data.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  } catch {
    return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  }
}
