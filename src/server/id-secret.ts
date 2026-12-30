import { decrypt, encrypt } from "./id-photos";

/** Seals a short text, such as an ID number, with the same kind of key as the ID photos. The result is text, safe to keep in a column. */
export function sealText(plain: string): string {
  return Buffer.from(encrypt(Buffer.from(plain, "utf8"))).toString("base64");
}

/** The text that sealText made. Throws if it was changed or the key is not the one that sealed it. */
export function openText(sealed: string): string {
  return Buffer.from(decrypt(Buffer.from(sealed, "base64"))).toString("utf8");
}
