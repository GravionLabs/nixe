# PDF fixtures

`doc.ps` is the source of `../vault/assets/doc.pdf` (two pages, an outline with two entries) and of
`protected.pdf` (the same document behind the user password `nixe`). Regenerate them with
Ghostscript:

```sh
gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -dPDFSETTINGS=/screen -o fixtures/vault/assets/doc.pdf fixtures/pdf/doc.ps
gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -dPDFSETTINGS=/screen -sOwnerPassword=owner -sUserPassword=nixe -o fixtures/pdf/protected.pdf fixtures/pdf/doc.ps
```
