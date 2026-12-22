import crypto from "node:crypto";

const verifyGithubSignature = (
  secret: string,
  rawBody: Buffer,
  signatureHeader: string | undefined,
): boolean => {
  if (!signatureHeader || !signatureHeader.startsWith("sha256")) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  const expected = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const actual = Buffer.from(signatureHeader, "utf8");

  if (expected.length !== actual.length) {
    return false;
  }

  return crypto.timingSafeEqual(expected, actual);
};

export default verifyGithubSignature;
