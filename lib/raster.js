// Reads Google's GeoTIFF files (rooftop mask, surface heights, color photo) into plain rasters for lib/takeoff.js and
// lib/photo.js.
import { fromArrayBuffer } from 'geotiff';
import { utmZoneOf } from './takeoff.js';

async function open(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const img = await (await fromArrayBuffer(ab)).getImage();
  const w = img.getWidth(), h = img.getHeight();
  const [minX, minY, maxX, maxY] = img.getBoundingBox();
  const keys = img.getGeoKeys() || {};
  return { img, grid: { w, h, res: (maxX - minX) / w, resY: (maxY - minY) / h, minX, maxY, zone: utmZoneOf(keys), keys } };
}

/**
 * Returns { w, h, res, resY, minX, maxY, zone, keys, data } where data is the first band.
 * zone is null when the file is not in a UTM projection (the caller decides what to do).
 * Pixels equal to the file's no-data value become NaN in floating-point bands.
 */
export async function readGeoTiff(buf) {
  const { img, grid } = await open(buf);
  const data = (await img.readRasters({ samples: [0] }))[0];
  const noData = img.getGDALNoData();
  if (noData != null && (data instanceof Float32Array || data instanceof Float64Array)) {
    for (let i = 0; i < data.length; i++) if (data[i] === noData) data[i] = NaN;
  }
  return { ...grid, data };
}

/**
 * The color photo: { w, h, res, resY, minX, maxY, zone, keys, bands: 3, data } with data a Uint8Array of w * h * 3,
 * red, green, blue interleaved. A one-band file is read as gray; samples wider than 8 bits are scaled to 8.
 */
export async function readGeoTiffRgb(buf) {
  const { img, grid } = await open(buf);
  const spp = img.getSamplesPerPixel(), n = grid.w * grid.h;
  const read = await img.readRasters({ samples: spp >= 3 ? [0, 1, 2] : [0] });
  const bands = spp >= 3 ? read : [read[0], read[0], read[0]];
  const bits = (img.getBitsPerSample && img.getBitsPerSample(0)) || 8, scale = bits > 8 ? 255 / (2 ** bits - 1) : 1;
  const data = new Uint8Array(n * 3);
  for (let b = 0; b < 3; b++) {
    const src = bands[b];
    for (let i = 0, k = b; i < n; i++, k += 3) data[k] = scale === 1 ? src[i] : Math.round(src[i] * scale);
  }
  return { ...grid, bands: 3, data };
}
