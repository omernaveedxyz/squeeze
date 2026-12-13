# squeeze

Compress images and PDFs down to an exact target size, entirely in the browser.
No uploads, no accounts, no server-side processing.

## Features

- Images: JPEG, PNG, WebP in; JPEG, WebP, or PNG out.
- PDFs: up to 30 pages, rasterized and rebuilt locally with PDF.js + pdf-lib.
- Target-size slider with fine-grained file-size increments (about 200 positions
  across the range; binary search over quality, then resolution).
- Draggable before/after divider with a full-screen comparison mode.
- Per-page preview and navigation for PDFs.
- All processing happens on-device in a Web Worker / canvas / PDF.js worker.

## Limits

- 50 MB input per file.
- PDFs are flattened: pages are re-encoded as JPEG, so text and links are no
  longer selectable. Very small targets may be unreachable; the UI shows the
  closest result.
- Password-protected PDFs are not supported.
- PDF render cap is about 70 megapixels across all pages; oversized documents are
  rejected with a clear message.

## Development

```bash
npm install
npm run dev
npm run typecheck
npm run build
npm run preview
```

## Deployment

CI runs on every branch and pull request and deploys a private preview at
`<branch>.squeeze-6mi.pages.dev` (the Pages project is named `squeeze`; Cloudflare
assigned the `squeeze-6mi` pages.dev subdomain because `squeeze.pages.dev` was
already taken). Merging to `main` updates production at
<https://squeeze.omernaveed.dev>.

The deploy workflow attaches `squeeze.omernaveed.dev` to the Cloudflare Pages
project `squeeze` on main. If the organization token does not have Pages edit
permission, the step logs a warning and the domain can be attached once in the
Cloudflare dashboard under Workers & Pages -> squeeze -> Custom domains.

Do not deploy by hand and never commit Cloudflare credentials.
