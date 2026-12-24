/**
 * Uploaded CSVs come as UTF-8 or Windows-1252 (titles with "–", "’").
 * SheetJS would read 1252 bytes as Latin-1 control characters, and campaign
 * names / search terms must be byte-identical across files to join, so
 * non-UTF-8 text files are converted to UTF-8 first. Binary workbooks pass
 * through untouched.
 */
export function toUtf8Csv(buf: Buffer): Buffer {
  const binary = (buf[0] === 0x50 && buf[1] === 0x4b) || (buf[0] === 0xd0 && buf[1] === 0xcf);
  if (binary) return buf;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return buf;
  } catch {
    return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(decodeWindows1252(buf), 'utf8')]);
  }
}

// Node's TextDecoder('windows-1252') decodes as plain Latin-1 in some builds, so map 0x80–0x9F by hand.
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d,
  0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a,
  0x153, 0x9d, 0x17e, 0x178,
];

export function decodeWindows1252(buf: Buffer): string {
  let out = '';
  for (let i = 0; i < buf.length; i += 8192) {
    const codes = Array.from(buf.subarray(i, i + 8192), (b) =>
      b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80]! : b
    );
    out += String.fromCharCode(...codes);
  }
  return out;
}
