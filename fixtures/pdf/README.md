# PDF fixtures

`doc.ps` is the source of `../vault/assets/doc.pdf` (two pages, an outline with two entries) and of
`protected.pdf` (the same document behind the user password `nixe`). Regenerate them with
Ghostscript:

```sh
gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -dPDFSETTINGS=/screen -o fixtures/vault/assets/doc.pdf fixtures/pdf/doc.ps
gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -dPDFSETTINGS=/screen -sOwnerPassword=owner -sUserPassword=nixe -o fixtures/pdf/protected.pdf fixtures/pdf/doc.ps
```

`links.pdf` is the PDF of the link tests of the PDF tab (`e2e/pdf.e2e.ts`, #836): every kind of link,
a URL in the text, a form field, an attachment and JavaScript actions. `links.mjs` writes it:

```sh
node fixtures/pdf/links.mjs
```
