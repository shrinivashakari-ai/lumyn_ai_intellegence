export const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_UPLOAD_BYTES = 50 * 1024 * 1024;

export const IMAGE_UPLOAD_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

function getExtension(file) {
  const filename = typeof file?.name === "string" ? file.name : "";
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
}

export function getImageUploadError(file, label = "image") {
  if (!file) return null;
  if (!IMAGE_EXTENSIONS.has(getExtension(file))) {
    return `Choose a PNG, JPG, WEBP, or GIF ${label}.`;
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return `${label[0].toUpperCase()}${label.slice(1)} must be 10 MB or smaller.`;
  }
  return null;
}

export function getPdfUploadError(file, label = "PDF file") {
  if (!file) return null;
  if (getExtension(file) !== ".pdf") {
    return `Choose a ${label}.`;
  }
  if (file.size > MAX_PDF_UPLOAD_BYTES) {
    return `${label[0].toUpperCase()}${label.slice(1)} must be 50 MB or smaller.`;
  }
  return null;
}
