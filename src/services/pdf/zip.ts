export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Creates a standard uncompressed (STORE, method 0) ZIP archive from in-memory byte arrays.
 * Ideal for already-compressed formats such as PNG and JPEG with zero external dependencies.
 */
export function createStoreZip(entries: ZipEntryInput[], modifiedAt = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime(modifiedAt);

  const prepared = entries.map((entry) => {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = encoder.encode(cleanName);
    const crc = computeCrc32(entry.data);
    return {
      nameBytes,
      data: entry.data,
      crc,
      size: entry.data.byteLength,
    };
  });

  let localHeadersTotal = 0;
  let centralDirTotal = 0;
  for (const item of prepared) {
    localHeadersTotal += 30 + item.nameBytes.byteLength + item.size;
    centralDirTotal += 46 + item.nameBytes.byteLength;
  }

  const totalSize = localHeadersTotal + centralDirTotal + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  const offsets: number[] = [];
  let offset = 0;

  // Local file headers + payloads
  for (const item of prepared) {
    offsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.size, true);
    view.setUint32(offset + 22, item.size, true);
    view.setUint16(offset + 26, item.nameBytes.byteLength, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;

    output.set(item.nameBytes, offset);
    offset += item.nameBytes.byteLength;

    output.set(item.data, offset);
    offset += item.size;
  }

  const centralDirOffset = offset;

  // Central directory headers
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central directory signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 10, 0, true); // Compression method: STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.size, true);
    view.setUint32(offset + 24, item.size, true);
    view.setUint16(offset + 28, item.nameBytes.byteLength, true);
    view.setUint16(offset + 30, 0, true); // Extra field length
    view.setUint16(offset + 32, 0, true); // File comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal attributes
    view.setUint32(offset + 38, 0, true); // External attributes
    view.setUint32(offset + 42, offsets[i], true); // Relative offset of local header
    offset += 46;

    output.set(item.nameBytes, offset);
    offset += item.nameBytes.byteLength;
  }

  // End of central directory record
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true); // Disk number
  view.setUint16(offset + 6, 0, true); // Start disk
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirTotal, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true); // Comment length

  return output;
}
