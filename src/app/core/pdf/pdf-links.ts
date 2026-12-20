import type { EventBus, PDFLinkService } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

import type { PdfViewerModule } from "./pdfjs";

/** The schemes of a link in a PDF that the system opener gets; every other link does nothing. */
export const PDF_LINK_SCHEMES: readonly string[] = ["http:", "https:", "mailto:"];

/** The URL a link of a PDF opens with the system opener, or null for any other scheme. */
export function openablePdfUrl(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed && PDF_LINK_SCHEMES.includes(parsed.protocol) ? parsed.href : null;
}

/**
 * The link service of the PDF tab (ADR 0013): internal links and named destinations jump inside the
 * document (the `PDFLinkService` of PDF.js); a link with a URL never navigates the WebView, as it
 * sets no `target` and its click always returns false. An `http`, `https` or `mailto` link goes to
 * `openExternal`; any other scheme does nothing. Attachments have no content, so none opens.
 */
export function createPdfLinkService(
  pdfjs: PdfViewerModule,
  eventBus: EventBus,
  openExternal: (url: string) => void,
): PDFLinkService {
  class SafeLinkService extends pdfjs.PDFLinkService {
    override addLinkAttributes(link: HTMLAnchorElement, url: string): void {
      const openable = openablePdfUrl(url);
      link.removeAttribute("target");
      link.rel = "noopener noreferrer nofollow";
      if (openable) {
        link.href = openable;
        link.title = withoutCredentials(openable);
      } else {
        link.removeAttribute("href");
        link.title = $localize`:@@pdf.link.notOpened:Not opened: ${withoutCredentials(url)}:url:`;
      }
      link.onclick = () => {
        if (openable) openExternal(openable);
        return false;
      };
    }

    /** No attachment opens: PDF.js opens nothing for content it does not get. */
    override getAttachmentContent(): ReturnType<PDFLinkService["getAttachmentContent"]> {
      return Promise.resolve(
        null as unknown as Awaited<ReturnType<PDFLinkService["getAttachmentContent"]>>,
      );
    }
  }
  return new SafeLinkService({ eventBus });
}

/** A URL to show: a user name and a password in it are left out, as PDF.js does. */
function withoutCredentials(url: string): string {
  const parsed = URL.parse(url);
  if (!parsed || (!parsed.username && !parsed.password)) return url;
  parsed.username = parsed.password = "";
  return parsed.href;
}
