// Writes fixtures/pdf/links.pdf, the PDF of the link tests of the PDF tab (#836): two pages, the first
// with one line per kind of link, a URL in plain text (PDF.js links it), a form field, a file
// attachment and JavaScript in four places (open action, document script, link action, field
// action). Every script would jump to page 2 if it ran.
// Run it from the repository root: `node fixtures/pdf/links.mjs`.
import { writeFileSync } from "node:fs";

/** The script of every JavaScript action: it would show page 2 (`pageNum` is 0-based). */
const JS = "(this.pageNum = 1;)";

/** The lines of page 1 from the top: the text and the action of the link over it. */
const LINKS = [
  ["Internal link to page 2", "/Dest [4 0 R /XYZ 0 792 null]"],
  ["Named destination chapter2", "/Dest /chapter2"],
  ["Web link https", "/A << /S /URI /URI (https://example.com/paper) >>"],
  ["Web link http", "/A << /S /URI /URI (http://example.org/) >>"],
  ["Mail link", "/A << /S /URI /URI (mailto:author@example.com) >>"],
  ["FTP link", "/A << /S /URI /URI (ftp://example.com/file.txt) >>"],
  ["Telephone link", "/A << /S /URI /URI (tel:+41000000000) >>"],
  ["File link", "/A << /S /URI /URI (file:///etc/hosts) >>"],
  ["JavaScript URI", "/A << /S /URI /URI (javascript:alert(1)) >>"],
  ["Launch action", "/A << /S /Launch /F (calc.exe) >>"],
  ["JavaScript action", `/A << /S /JavaScript /JS ${JS} >>`],
];

const TOP = 690;
const STEP = 28;
const lineY = (i) => TOP - i * STEP;
const fieldY = lineY(LINKS.length);
const attachmentY = lineY(LINKS.length + 1);
/** A URL that is text only, without a link annotation. */
const TEXT_URL = "https://example.net/text";

const text = (x, y, size, s) => `BT /F1 ${size} Tf ${x} ${y} Td (${s}) Tj ET`;
const page1 = [
  text(72, 730, 24, "Links"),
  ...LINKS.map(([label], i) => text(72, lineY(i), 12, label)),
  text(72, fieldY, 12, "Form field"),
  text(72, attachmentY, 12, "Attachment"),
  text(72, lineY(LINKS.length + 2), 12, TEXT_URL),
].join("\n");
const page2 = [
  text(72, 720, 24, "Chapter 2"),
  text(72, 690, 12, "The second page of the links PDF."),
].join("\n");
const fieldAppearance = "0.9 g 0 0 200 20 re f BT /F1 12 Tf 0 g 4 6 Td (Fill me) Tj ET";
const attachment = "A file attached to the links PDF.\n";

const LINK_BASE = 10;
const linkRefs = LINKS.map((_, i) => `${LINK_BASE + i} 0 R`);

const stream = (dict, body) => `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;

const objects = {
  1: `<< /Type /Catalog /Pages 2 0 R /Dests 6 0 R /OpenAction 7 0 R
   /Names << /JavaScript << /Names [(init) 7 0 R] >> /EmbeddedFiles << /Names [(note.txt) 41 0 R] >> >>
   /AcroForm << /Fields [30 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 5 0 R >> >> >> >>`,
  2: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
  3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >>
   /Contents 8 0 R /Annots [${linkRefs.join(" ")} 30 0 R 40 0 R] >>`,
  4: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >>
   /Contents 9 0 R >>`,
  5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  6: "<< /chapter2 [4 0 R /XYZ 0 792 null] >>",
  7: `<< /S /JavaScript /JS ${JS} >>`,
  8: stream("", page1),
  9: stream("", page2),
  ...Object.fromEntries(
    LINKS.map(([, action], i) => [
      LINK_BASE + i,
      `<< /Type /Annot /Subtype /Link /Rect [68 ${lineY(i) - 4} 300 ${lineY(i) + 14}] /Border [0 0 0] ${action} >>`,
    ]),
  ),
  30: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Fill me) /F 4 /P 3 0 R
   /Rect [160 ${fieldY - 6} 360 ${fieldY + 14}] /DA (/F1 12 Tf 0 g) /AP << /N 31 0 R >>
   /AA << /K << /S /JavaScript /JS ${JS} >> /Fo << /S /JavaScript /JS ${JS} >> >> >>`,
  31: stream("/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << /Font << /F1 5 0 R >> >>", fieldAppearance),
  40: `<< /Type /Annot /Subtype /FileAttachment /Rect [160 ${attachmentY - 4} 178 ${attachmentY + 14}]
   /Name /Paperclip /Contents (note.txt) /FS 41 0 R /F 4 >>`,
  41: "<< /Type /Filespec /F (note.txt) /UF (note.txt) /EF << /F 42 0 R >> >>",
  42: stream("/Type /EmbeddedFile", attachment),
};

const ids = Object.keys(objects).map(Number);
const size = Math.max(...ids) + 1;
let pdf = "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n";
const offsets = new Map();
for (const id of ids) {
  offsets.set(id, Buffer.byteLength(pdf, "latin1"));
  pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
}
const xref = Buffer.byteLength(pdf, "latin1");
pdf += `xref\n0 ${size}\n0000000000 65535 f \n`;
for (let id = 1; id < size; id++) {
  const offset = offsets.get(id);
  pdf +=
    offset === undefined
      ? "0000000000 65535 f \n"
      : `${String(offset).padStart(10, "0")} 00000 n \n`;
}
pdf += `trailer\n<< /Size ${size} /Root 1 0 R /Info << /Title (Nixe Links PDF) >> >>\nstartxref\n${xref}\n%%EOF\n`;

writeFileSync(new URL("./links.pdf", import.meta.url), Buffer.from(pdf, "latin1"));
