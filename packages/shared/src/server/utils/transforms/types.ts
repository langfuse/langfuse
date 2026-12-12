export type StreamTransformationOptions = {
  /**
   * CSV only. Prepends a UTF-8 BOM to the file.
   *
   * Excel on Windows ignores the HTTP `charset` and falls back to the system
   * ANSI codepage (e.g. CP949 in Korea) when a downloaded .csv has no BOM,
   * which garbles non-ASCII text. Enable this for exports a human downloads
   * and opens in a spreadsheet; leave it off for machine-consumed exports,
   * where the extra bytes leak into the first header name.
   */
  bom?: boolean;
};
