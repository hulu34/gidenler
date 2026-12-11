export const REVIEW_AUTHOR_ACK_VERSION = "2026-12-11-v1";
export const REVIEW_AUTHOR_ACK_REQUIRED = "Yayımlamadan önce yazarlık beyanını ve topluluk kurallarını onayla.";

export function hasReviewAuthorAck(input: unknown): boolean {
  return typeof input === "object" && input !== null &&
    Object.prototype.hasOwnProperty.call(input, "authorAcknowledgment") &&
    (input as { authorAcknowledgment?: unknown }).authorAcknowledgment === REVIEW_AUTHOR_ACK_VERSION;
}
