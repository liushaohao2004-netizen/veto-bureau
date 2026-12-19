// CRC-32/ISO-HDLC catches transmission errors only. It grants no authority.
export function crc32(...chunks: Uint8Array[]): number {
  let crc = -1;
  for (const chunk of chunks) {
    for (const byte of chunk) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
  }
  return (~crc) >>> 0;
}
