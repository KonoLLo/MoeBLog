/** Shared UTF-8 bounds for inert LX file registration and browser execution.
 * D1's maximum string/row size is 2,000,000 bytes; leave ample envelope margin. */
export const LX_SCRIPT_MAX_BYTES = 512 * 1024
export const LX_ENVELOPE_MAX_BYTES = 1536 * 1024
export const LX_IMPORT_MAX_BYTES = 1792 * 1024
const encoder = new TextEncoder()
export const lxUtf8Bytes = (value: string): number => encoder.encode(value).byteLength
