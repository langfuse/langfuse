import { Transform } from "stream";

/** UTF-8 byte order mark. Excel needs it to read a downloaded CSV as UTF-8. */
export const UTF8_BOM = String.fromCodePoint(0xfeff);

/**
 * Prepends the UTF-8 BOM to a byte stream, once, ahead of its first bytes.
 * An empty stream stays empty.
 */
export function prependUtf8Bom(): Transform {
  let written = false;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (!written && chunk.length > 0) {
        written = true;
        callback(null, Buffer.concat([Buffer.from(UTF8_BOM, "utf8"), chunk]));
        return;
      }
      callback(null, chunk);
    },
  });
}
