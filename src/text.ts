/** Bytes as text without a byte order mark. Windows PowerShell writes UTF-16 with `>`. */
export function decode(bytes: Uint8Array): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
  return new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes);
}
