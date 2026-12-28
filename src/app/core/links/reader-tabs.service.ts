import { Injectable, Injector, inject } from "@angular/core";

import { EpubTabsService } from "../epub/epub-tabs.service";
import { isPdfPath, isRemoteEpubUrl } from "../markdown/paths";
import { PdfTabsService } from "../pdf/pdf-tabs.service";

/** Opens a file that a tab of its own reads (`isReaderPath`) with the service of its kind. */
@Injectable({ providedIn: "root" })
export class ReaderTabsService {
  // The two services are looked up when a file opens: a list of files does not start them.
  private readonly injector = inject(Injector);

  /**
   * Opens a PDF in the PDF tab and an EPUB book (also one on the web) in the reader tab, at the
   * passage of the highlight with the id `highlight` when there is one.
   */
  async open(path: string, highlight: string | null = null): Promise<void> {
    // The URL of a web book may end in `.pdf` (in its query): it stays a book.
    const pdf = isPdfPath(path) && !isRemoteEpubUrl(path);
    const opener = this.injector.get<EpubTabsService | PdfTabsService>(
      pdf ? PdfTabsService : EpubTabsService,
    );
    await (highlight ? opener.open(path, { highlight }) : opener.open(path));
  }
}
