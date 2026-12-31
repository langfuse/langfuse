import { secretKeyPrefix } from "@langfuse/shared";

const secretKeyPattern = new RegExp(`${secretKeyPrefix}[A-Za-z0-9_-]+`, "g");

/** replacePastedSecretKeys swaps each secret key in text for what the lookup returns and drops secrets it finds no match for */
export async function replacePastedSecretKeys(
  text: string,
  findPublicKey: (secretKey: string) => Promise<string | null>,
): Promise<{ text: string; unmatched: number }> {
  const secretKeys = [...new Set(text.match(secretKeyPattern) ?? [])];
  if (secretKeys.length === 0) return { text, unmatched: 0 };

  const publicKeys = new Map(
    await Promise.all(
      secretKeys.map(
        async (secretKey) =>
          [
            secretKey,
            await findPublicKeyOrNull(findPublicKey, secretKey),
          ] as const,
      ),
    ),
  );
  return {
    text: collapseSpaces(
      text.replace(
        secretKeyPattern,
        (secretKey) => publicKeys.get(secretKey) ?? "",
      ),
    ),
    unmatched: [...publicKeys.values()].filter((publicKey) => !publicKey)
      .length,
  };
}

/** findPublicKeyOrNull treats a failed lookup as no match, so a secret is never kept */
async function findPublicKeyOrNull(
  findPublicKey: (secretKey: string) => Promise<string | null>,
  secretKey: string,
): Promise<string | null> {
  try {
    return await findPublicKey(secretKey);
  } catch {
    return null;
  }
}

/** collapseSpaces joins the runs of spaces a dropped secret leaves behind */
function collapseSpaces(text: string): string {
  return text.replace(/ {2,}/g, " ");
}
