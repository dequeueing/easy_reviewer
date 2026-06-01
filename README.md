# Easy Reviewer

Easy Reviewer is a browser-based helper for reviewing academic papers. Load a PDF, select text, add reviewer comments, and export your notes grouped by paper section.

## Features

- Open and render local PDF files in the browser
- Select text directly in the PDF and attach comments
- Assign annotation types: question, concern, strength, or note
- Detect common paper sections and let users correct section boundaries
- Persist PDFs, sections, zoom level, and annotations locally in the browser
- Export section-grouped review notes as Markdown

## Quick Start

This is a static web app. No build step is required.

```bash
python3 -m http.server 8000
```

Then open:

```text
http://127.0.0.1:8000/
```

You can also use any static file server.

## Data Storage

Easy Reviewer stores review state in your browser:

- Annotation metadata is saved in `localStorage`
- Recently loaded PDFs are cached in `IndexedDB`

Nothing is uploaded to a server by this app.

## Current Limitations

- Section detection is heuristic and works best with common academic paper headings.
- PDF text selection depends on the embedded text layer in the PDF.
- There is no cloud sync or multi-device storage yet.

## Roadmap

- Better section outline editing
- More export templates
- Import/export review sessions as JSON
- Optional structured PDF parsing via tools such as GROBID

## License

MIT
