export type WikiImageFigureAlign = 'left' | 'center' | 'right';

const DEFAULT_WIDTH = 700;

function escapeAttr(value: string): string {
  return value.replace(/"/g, '&quot;').replace(/</g, '');
}

function escapeMarkdownLinkText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/]/g, '\\]');
}

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function buildWikiImageFigureMarkup(
  attachmentId: string,
  alt: string,
  width: number = DEFAULT_WIDTH,
  align: WikiImageFigureAlign = 'center'
): string {
  const src = `/api/wiki/attachments/${attachmentId}/download?variant=preview`;
  const alignClass = `nogira-img-align-${align}`;
  const safeAlt = escapeAttr(alt.trim() || 'image');
  const lines = [
    `<figure class="${alignClass}">`,
    '  <img',
    `    src="${src}"`,
    `    width="${Math.round(width)}"`,
    `    alt="${safeAlt}"`,
    '  />',
    '</figure>',
  ];
  return `\n\n${lines.join('\n')}\n\n`;
}

export function buildWikiAttachmentLinkMarkup(attachmentId: string, fileName: string): string {
  const href = `/api/wiki/attachments/${attachmentId}/download?variant=original`;
  return `[${escapeMarkdownLinkText(fileName.trim() || 'file')}](${href})`;
}

export function isImageMime(mimeType: string): boolean {
  return IMAGE_MIME.has((mimeType || '').toLowerCase());
}

export function buildSuggestedMarkupForAttachment(params: {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  alt?: string;
}): string {
  if (isImageMime(params.mimeType)) {
    return buildWikiImageFigureMarkup(params.attachmentId, params.alt ?? params.fileName);
  }
  return buildWikiAttachmentLinkMarkup(params.attachmentId, params.fileName);
}
