# RayPDF

(Formerly Signy. Storage keys still use the old name on purpose: the IndexedDB database `signy`, the `signy:` localStorage prefix. Renaming them would wipe returning users' signatures and settings. The verifier also accepts the old `signy-verify:v1:` marker.)

## Product Vision

RayPDF is a privacy-first, in-browser PDF editor: signing, form filling, markup, redaction, page edits, and verification.

Its headline feature, and what sets it apart from other PDF tools, is protecting scanned handwritten signatures by binding them to the document context using watermarking techniques.

RayPDF is **not** a replacement for PKI-based digital signatures. It is a lightweight protection layer for organizations that still rely on handwritten signature images.

The application should feel modern, approachable, and extremely easy to use.

The entire signing process should take less than one minute.

---

# Core Principles

- Privacy first.
- Everything runs locally in the browser.
- No backend.
- No database.
- No authentication.
- No cloud storage.
- Never upload user files.
- GitHub Pages compatible.

---

# Tech Stack

Framework

- Svelte 5 (runes)
- Vite
- TypeScript (strict)

Styling

- Tailwind CSS (`darkMode: 'class'`)

PDF

- pdf.js (`pdfjs-dist`) — rendering, text layer, text extraction
- pdf-lib (`@cantoo/pdf-lib` fork) — export, redaction, page operations, form filling, metadata

Other

- `idb` — IndexedDB for the saved signature
- JSZip — multi-file downloads
- docx — Save as Word, loaded on first use
- marked — parses Markdown files being added, loaded on first use
- tesseract.js — text recognition in scans, loaded on first use
- `vite-plugin-pwa` — offline support (prompt-to-update, never auto-reload)

Image Processing

- HTML Canvas API

Future

- OpenCV.js

Deployment

- GitHub Pages (`npm run deploy` → `gh-pages` branch)

---

# User Experience

The application should require as few clicks as possible.

Avoid dialogs and unnecessary configuration.

Users should immediately understand what to do.

The interface should feel similar to modern tools like Canva or Figma: drag, drop, resize.

Toolbar buttons are icon-only, with instant tooltips (`lib/utils/tooltip.ts`) instead of native `title` delays. Two exceptions in the bottom toolbar: Signature, the headline feature, stands out (`primary` in ToolButton: tinted, with "Sign" beside its icon), and on a touch screen (`touchScreen`), which shows no tooltips, every tool has its short `name` under its icon.

---

# User Flow

## First Visit

Display a large Add PDF upload card (one or more files), the feature showcase (`FeatureGrid`) below it, and the FAQs (`Faq`) last; Sign with the watermarked signature (WatermarkIllustration) leads, and every user-facing feature appears either in a row or in the "Also in RayPDF" list below them. PDFs added there (picked, dropped, or from Drive) open straight in the editor, one tab each; the "Verify it" link below the card picks PDFs to check in place instead (App's `mode`), and from there they can still open in the editor. Signatures are added inside the editor's Signature panel.

The upload card supports:

- Drag & Drop
- Click to Browse

After the signature is uploaded:

Store it locally using IndexedDB.

---

## Returning Users

Automatically load the saved signature.

Display:

- Signature preview
- Replace Signature
- Delete Signature

Users should only need to upload a new PDF.

---

## PDF Editor

Display the PDF using pdf.js, with one tab per open document. Pages scroll continuously: PDFPages loads the file and stacks a placeholder of each page's real size, mounting a PDFViewer (one page: canvas, text layer, overlays, its own `pageNumber` prop) only for pages near the view. The slots are keyed by page key (see the sidebar below) and PDFViewer skips redrawing its canvas and text layer while its `pageKey` is unchanged, so a reorder moves the pages instead of drawing them again; an edit that changes a page's content without its shape passes `changesPages` to `editPages` (as text recognition does) so it gets a fresh key. A zoom doesn't clear the canvas: PDFViewer stretches the drawing there with CSS at once, sets the text layer's `--scale-factor` (`rescaleTextLayer`), and draws the page again once the zoom has rested (`ZOOM_SETTLE_MS`), `buffered` (`renderPageToCanvas` draws on a canvas of its own and copies it over in one step); thumbnails resized by the sidebar or grid are redrawn buffered too. The page in view becomes `pageNumber` in the store, pointerdown on a page makes it current without scrolling, and any other change to `pageNumber` scrolls to that page. Anything shared across pages (like `selectedTextId`) must not be cleared by a page that doesn't hold it.

Left sidebar: page thumbnails, made only once they come near the view (until then an empty box of the same size that already takes drags, drops, and the menu; `watchNearView` in `lib/utils/nearView.ts`, one observer for the whole list, shared with PDFPages) and drawn only near it, with redaction boxes overlaid (not re-rendered). The list is keyed by each page's key (`lib/pdf/pageKeys.ts`, carried from file to file by `editPages`; pages that are new, rotated, or cropped get fresh keys), so a reorder or its undo moves the thumbnails with their canvases instead of drawing them again. The thumbnail menu's "Save page as" submenu (ContextMenu `children`) saves PDF, PNG, or JPG; images are rendered from the exported PDF (`lib/pdf/pageImages.ts`), so they match the saved file. Click to jump, drag and drop to reorder pages; the thumbnail's right-click menu rotates, moves up or down, duplicates, inserts a blank page after, or deletes (there's no per-thumbnail toolbar; on a touch screen a ⋯ button opens the same menu). Several pages can be selected (Ctrl/Shift-click, checkboxes) to rotate, save, or delete together; dragging a selected page moves them all (`movePages` in the editor store, `orderAfterMove` in `lib/pdf/pageOrder.ts`). A move, delete, duplicate, or page rotation doesn't wait for the file to be rewritten: `reorderLater` gives the document a `ReorderedFile` (the old file's bytes plus which original page goes where, left out if deleted, repeated if duplicated, with an extra turn per page; these edits combine, and the original arrangement gives back the original file), which docCache shows as a rearranged view of the old file's pdf.js document (pages renumbered, `numPages` and `getPageIndex` too, a turned page's `rotate` and default viewport rotation). Its bytes are written in a worker (`reorderWorker.ts`, `reorderBytes.ts`; on the page if the worker fails) either when something reads them (its `arrayBuffer()`, so export and other page edits just wait) or two seconds after the order last changed (`writePendingOrder` in the editor store, which then swaps the written file in, keeping the page keys, and waits while a page edit is under way). A written file stays a view of its arrangement (`arrangementOf`: docCache parses nothing new, and later moves combine with it), the ReorderedFile holds it only weakly, and undo history keeps the light ReorderedFile (`unwritten`), written again if brought back, so page moves cost undo no copies of the file. Other page edits do leave a copy per step: `editorHistory.ts` drops the oldest steps once those copies pass `MAX_HISTORY_BYTES`. Anything that reads a document's bytes must go through `arrayBuffer()` / `text()`, never `slice` or `stream`. The two buttons at the top of the sidebar switch it (`pageSidebarView` in `stores/layout.ts`, persisted; the grid is always thumbnails) to HeadingList: `readHeadings` in `lib/pdf/headings.ts` gives the PDF's bookmarks that lead somewhere (`resolveDestination` in `links.ts`), or, without any, the headings Save as Markdown would find (`documentBlocks` in `markdown.ts`), read from the shared pdf.js document with each page's lines cached by page key, so a page edit only reads changed pages. A click goes through `scrollToPlace` (`stores/pageScroll.ts`: a page and a fraction down it), which PDFPages carries out. The page grid (`pageGridOpen` in `stores/layout.ts`, the top Toolbar's grid button, Escape or Done closes it) is the same PageSidebar with `grid`: EditorView shows it in place of the sidebar, page column, tool panel, and bottom toolbar, and opening it turns the tools off; thumbnails are `pageGridSize` wide (persisted; the slider, the buttons beside it, and, while the grid is open, Ctrl+wheel and Ctrl+= / − / 0 set it through `stepPageGridSize`), drop slots come from the left/right half of a page, and a double-click opens that page. PDF or Markdown files dropped on the sidebar are inserted between the thumbnails nearest the pointer (the sidebar's own drop handler, which stops the drop reaching App's open-as-tab handler): `insertPdfs` in the editor store, through `insertPdfFiles` (`pageOps.ts`, form fields joined as in a merge) and `editPages`, whose `addsItems` brings back items an earlier RayPDF save kept editable, in the same undo step. Page edits rewrite the file (`lib/pdf/pageOps.ts`) and go through `editPages` in `stores/editor.ts`, which renumbers everything placed on the pages and keeps the old file for undo. While one runs (`trackPageEdit` in `stores/pageEdits.ts`, which `movePages` also wraps), PageEditStatus shows "Updating pages…" over the pages or the grid.

The PDF's own form fields are drawn as HTML inputs over the page (`lib/pdf/forms.ts`); values are stored per document by field name and written into the real fields on export. The canvas also draws the fields with the value they were saved with, so the inputs must stay opaque, and `screenshot.ts` clears a field before drawing its value. A list (`list`, a choice field that isn't a dropdown) holds an array of export values. The PDF's own links (`lib/pdf/links.ts`) get clickable boxes the same way, active when the form fields are: http/https/mailto open in a new tab, internal destinations scroll to their exact spot (`destinationOffset`, `scrollToPlace`); resting on a link doesn't trigger hover text selection. Anything placed without pointing at a spot (Add image, a click on the panel's signature) goes to `visibleCenter` (`lib/utils/visibleCenter.ts`), the middle of the part of the page in view. PDF or Markdown files dropped anywhere else in the editor, a page included, open as tabs (App's drop handler, `stores/addDocuments.ts`, shared with the toolbar's add tab); a page's own drop handler places only a dragged signature or an image file and leaves documents to bubble up. While a document has unsaved work (`hasUnsavedWork` in `export.ts`, also behind the tab's close question), EditorView has the browser ask before the page is left. The same `hasUnsavedWork` puts the blue dot on a tab. Tabs can be selected together (Ctrl/Shift-click, DocumentTabs' `picked`); the tab menu closes them or merges them: `mergeDocuments` in the editor store joins the files with `mergePdfFiles` (`pageOps.ts`: the first file is the base, the others' pages and form fields are copied in, each document's view rotation is written into its pages) and offsets every placed item's page, so nothing is flattened.

Right sidebar (ToolPanel): the active tool's options (`stores/toolPanel.ts`). For the Signature tool (`stores/signatureTool.ts`) it's SignaturePanel: the saved signatures, placement helpers (Use last position, Apply Signature to All Pages, Apply to All Documents), and watermark controls; on the canvas the Signature tool behaves like Move, click-to-place is its sub-mode and turns off with it, and closing the panel turns the tool off. The Page numbers tool (`stores/pageNumbersTool.ts`, PageTextOptions with a Page numbers tab, PageNumberOptions, and a Header & footer tab, HeaderFooterOptions) works the same way: its settings live on the document (`pageNumbers`, `headerFooter`, undoable; `headerFooter` is null when every slot is empty). `pageLabels` in `lib/pdf/headerFooter.ts` turns both into the `PageLabel`s of a page (placeholders `{page}` `{pages}` `{date}` `{file}` filled in), which PDFViewer previews, `screenshot.ts` draws, and `drawPageLabels` in `lib/pdf/pageNumbers.ts` draws on export (positioned on the page as shown, so rotated pages stay upright). Watermark (`stores/pageWatermarkTool.ts`, PageWatermarkOptions) works like Page numbers too: the document's `pageWatermark` (undoable, null for none) is a word or a picture (`imageId` in `stores/images.ts`), once in the middle or tiled, turned by `angle`; `lib/pdf/pageWatermark.ts` lays the stamps out in points on the page as shown (`watermarkSize`, `watermarkCenters`, text measured by the browser everywhere) for PDFViewer's preview, `screenshot.ts`, and export (`drawPageWatermark`, right after redaction, under everything placed). It's a deliberate stamp on the pages, unrelated to the signature's visible watermark. Shapes (`stores/shapeTool.ts`, ShapeOptions) draws `PlacedShape`s by dragging on the page; images (`PlacedImage`, the picture itself kept in memory in `stores/images.ts`, by `imageId`) come from the toolbar's Add image (via `pendingImage`, placed by the page in view), a dropped image file, or the page menu. Both are moved and resized by PlacedBox (which also turns shapes: `PlacedShape.angle`, degrees clockwise about the box's centre like a signature's, applied by `shapeTurner` on export and by a canvas rotate in `screenshot.ts`; lines and arrows instead get PlacedBox's `line` mode: grabbed along the line only, reshaped by dragging either end, which folds any old `angle` into the box and flips, no shape has an Edit menu item (double-click opens its style); closed kinds are outlined by `shapeOutline` (path ops in the inset box, never mirrored by flips) and drawn through `pathData` / `tracePath` / `drawSvgPath`, so a new closed kind only needs a case there, a label in `SHAPE_LABELS` (`stores/shapeTool.ts`), and an icon in ShapeOptions; an arrow's `arrowHead` is open strokes or a filled outline, from `lineGeometry`'s `strokes` / `fills`; `lineStyle` patterns the outline or only the first stroke, the line itself, via `dashPattern` with round caps, and a patterned arrow's shaft stays a stroke), drawn by ShapeGraphic / `<img>` on screen, `lib/pdf/shapes.ts` on export (shared geometry, images upright on rotated pages), and `screenshot.ts`; a new item list on the document goes in `PageItems`, `PAGE_ITEM_LISTS`, and `SCALED_FIELDS` (`stores/editorTypes.ts`) so zoom, rotation, and page edits carry it. Signatures, text boxes, shapes, and images (`ItemKind` / `ItemRef` in `stores/editor.ts`, list keys in `ITEM_LISTS`) can be selected together on one page: Shift/Ctrl-click, a selection box (the Select objects tool, `stores/objectSelectTool.ts`, from anywhere but an item, or an Alt-drag with any tool; drawn by ItemSelection, Shift adds; while Alt is held, `altHeld` from `trackAltKey` in EditorView gives PDFViewer's wrapper the `alt-marquee` crosshair class in `app.css`), or the page menu's "Select all objects" fills `itemSelection` (`stores/itemSelection.ts`), separate from each kind's own single selection, which it replaces (PDFViewer's `currentItem` seeds it, `clearSingleSelection` drops it). ItemSelection (one per page, inside PDFViewer's wrapper) outlines the items, shows the arrange bar (align, distribute, duplicate, delete), drags the group from a capture-phase pointerdown ahead of the items' own handlers, and takes the keys in the capture phase (arrows, Delete, Ctrl+D, Escape). PlacedBox and the other window "click away" handlers must leave a multi-select click alone (`isMultiSelectClick`). Dragging an item or a group snaps it to the page's other items and the page (`lib/utils/snap.ts`; `snapItemPosition` / `snapDrag` in `stores/objectSelectTool.ts`, called by PlacedBox, SignatureLayer, TextBoxLayer, and ItemSelection, which also draws the guides; `snapToObjects` turns it off, persisted), so a new placeable kind's drag goes through it too, and ends with `clearSnapGuides`. The geometry is in `lib/utils/arrange.ts` (by `visualBounds`, so a turned signature counts as shown); the store calls `moveItems` / `duplicateItems` / `removeItems`, each one undo step. Ctrl+D or the item's menu duplicates a single item too. Stacking order (`lib/utils/stacking.ts`): each item's optional `z` (unset items sit above, in the old order images, shapes, signatures, text); `stackOrder` is the one order PDFViewer (z-index, inside a zero-size `isolation: isolate` wrapper holding the four item layers, above RedactionLayer), `screenshot.ts`, and export (one loop: `imageDrawer`, `drawPlacedShape`, `signatureDrawer`, `textDrawer`) follow. The item and group menus' Arrange submenu and Ctrl+] / Ctrl+[ (Shift: front / back) call `restackItems`, which gives every item on the page its index as `z`, one undo step. A new placeable kind joins by adding to `ItemKind`, `ITEM_LISTS`, and `ITEM_ATTRS`. Crop (`stores/cropTool.ts`, CropOptions, CropOverlay) frames the area to keep as fractions of the page as shown; `cropPages` / `uncropPages` in the editor store set the pages' crop box through `editPages` (`reshapesPages`, so placed items stay over the same content). Anything drawn over a whole page on export must use the visible area (pdf.js `page.view`), not the media box, as `redact.ts` does. Like Signature, Page numbers, and Watermark, Crop's panel can't be hidden: its × turns the tool off. Redact, Add Text, Comment, Select, Screenshot, and Shapes have their own panels in `components/toolOptions/` (with Add Text on, a click on the page while a box is selected or being typed in only saves and deselects it, PDFViewer's `onCanvasClick`; the next click adds a box. Text boxes have no floating style bar: TextOptions restyles the box in `selectedTextId`, and clicks inside `[data-tool-panel]` don't deselect it; a new `PlacedText` style field must be drawn the same way in PDFViewer, `screenshot.ts`, and `textRender.ts`, and superscript/subscript share `SCRIPT_SCALE` / `SCRIPT_SHIFT` from `stores/textTool.ts`); their × only hides the panel (`toolPanelOpen`, persisted) and an edge tab brings it back. A new tool with options needs a case in `activePanelTool` and in ToolPanel. An image's Properties (its menu item or a double-click; ImageOptions) isn't a tool: `imagePropertiesId` in `stores/toolPanel.ts` shows the panel with every tool off (the page behaves like Move), any tool turning on or Escape closes it, it follows the selection to another image, and a click that deselects the image closes it.

The bottom toolbar is positioned by EditorView, centred on the area right of the page sidebar including the panel, so it doesn't move when the panel opens (it only slides left if it would otherwise overlap the panel). When one row doesn't fit, FloatingControls (`layout`, from the `maxWidth` EditorView gives it) puts the tools in a row of their own under the page controls, or two, so none is hidden; on a phone the page controls go without previous / next and zoom in / out (`compact`). A new tool button needs nothing for this but a short `name` (ToolButton): the buttons are counted, and on a touch screen share the width as equal cells (`--tool-cell`, 46 to 54px, so a name over about nine letters won't fit).

Save / Print (ExportButton) sit at the right end of the top Toolbar; the chevron menu holds the other save options and, folded into one "Options" row that names those turned on (SaveOptions), the export toggles. Ctrl+S and Ctrl+P (ExportButton) save and print the edited PDF, like the Save and Print buttons; Ctrl+wheel (PDFPages, zooming around the pointer) and Ctrl+= / − / 0 (EditorView) zoom the document instead of the browser.

Small screens (`stores/layout.ts`): on `narrowScreen` (under 900px wide) the page sidebar is a drawer over the pages, closed at first and by `closePageDrawer` once something in it is picked; on `sheetPanel` (narrow and upright) ToolPanel is a sheet under the page column, with the toolbar above it; on `phoneScreen` (`max-sm`) the tabs have a row of their own, and there or on `shortScreen` the toolbar hides while a panel is open (`barHidden`, which leaves its messages). PDFPages' `fitToView` shows a page wider than the view fitted to it when its document opens, and again when a narrow screen turns, but never changes a zoom the user picked; so sizes of new items must follow the zoom (`textUnit`, `signatureSize` in `editorGeometry.ts`; Add Text's panel shows sizes for 100%). Touch: a tool that acts on a click waits for the tap to end (`onCanvasTap` in PDFViewer), since a finger coming down may be scrolling; one that draws by dragging needs `touch-none` on the page; anything shown on hover needs the `touch:` variant (`tailwind.config.js`), and tooltips don't show. PDFViewer draws its canvas `sharp` (`renderPageToCanvas`: screen resolution, up to 2x, sized in CSS), so a canvas's `width` isn't the page's size on screen.

The user drags the signature from the panel onto the document. The drop keeps the point where it was grabbed under the pointer (`SIGNATURE_GRAB_TYPE` in `lib/signature/layout.ts`, fractions of the preview), not its centre.

Supported interactions:

- Move
- Resize
- Rotate (any angle: the handle above it, the arrow keys on that handle, or its right-click menu)
- Edit (double-click, or Edit signature in its right-click menu: `openSignatureTool` turns the Signature tool on, with that placement's signature made active)

A placed signature's `angle` (degrees clockwise as shown, about the box's centre; the box itself is unturned) is drawn the same way by PDFViewer, `screenshot.ts`, and export (fitted in its box, upright on rotated pages, then turned). When the page view turns, `convertGeometry` keeps a signature's size and turns it with the page instead of reshaping its box.

Floating toolbar (bottom): undo/redo, page navigation, zoom (the percentage is a menu of common levels plus fit width / fit page), rotate, and the tools in one row without dividers: Move, Select, Select objects, Recognize text (a menu; pressed while waiting for an area), Add Text, Comment, Watermark, Signature, Shapes, Add image, Redact, Page numbers (with header & footer), Crop, Screenshot. There's no Zoom tool: Ctrl+wheel and the zoom controls cover it. A few seconds after the pointer leaves, the toolbar fades to semi-transparent (not while hovered, keyboard-focused, or a menu of it is open, nor on a touch screen, except a phone on its side).

Selecting text shows a markup toolbar (Copy, which keeps the selection and the toolbar; underline / strikethrough always black via `markupColorFor`; Comment; highlight beside its five colors; Escape closes it and drops the selection, caught by PDFViewer in the capture phase so the tool stays on); markups are stored per document as `PlacedHighlight` (one box per line, grouped by `groupId`, with `kind` and `color`) and exported as PDF Highlight / Underline / StrikeOut annotations (`lib/pdf/highlight.ts`). The toolbar starts with the selection's font (`lib/pdf/fontInfo.ts`): `textItemIndices` in `textLayer.ts` maps the selected spans back to pdf.js text content items (one span per item, same order), whose `fontName` looks up the font pdf.js loaded for drawing (`page.commonObjs`, its `name` / `bold` / `italic`), and whose transform gives the size. Copying the selection (Ctrl+C through EditorView's `copy` handler, the toolbar's Copy, the page menu) goes through `selectedText` in `lib/pdf/selectionText.ts`, which rebuilds lines and paragraphs from the text layer spans' positions (in the layer's order, unturned by `data-main-rotation`) so each paragraph is one line; a line-end hyphen is kept unless the page writes the joined word without it elsewhere (`joinHyphenated`). The toolbar's Comment button adds a highlight and a `PlacedComment` with that `groupId` in one step; such a comment is removed with its markup, follows it to duplicated pages, and is exported as the markup annotation's Contents instead of a sticky note.

Ctrl+F opens SearchBar (`stores/search.ts`, `lib/pdf/search.ts`): matches are counted from pdf.js text content and boxed on screen from the text layer; a pointerdown inside `[data-pdf-scroll-container]` closes it (window capture phase). Its Highlight all builds each page's text layer off screen (`findMatchBoxes`) so every match, mounted page or not, becomes a highlight markup in one undo step (`addHighlights`); it reports pages done for the bar's status and yields a frame every ~40 ms.

Recognize text (OCR; `stores/ocr.ts`, progress in OcrStatus; the languages in `lib/pdf/ocrLanguages.ts`, Western Latin only since the invisible text uses Helvetica, picked in the toolbar menu and persisted as `ocrLanguage`) is an action, not a tool: the floating toolbar button's menu (this page, every page, or an area), the page and thumbnail menus, and SearchBar's "No results". "In an area" waits for a drag on a page (`ocrAreaMode`, the `selecting` status, a PDFViewer overlay like Screenshot's); it behaves like a tool (turning on any other tool, Move, or Escape ends it), recognizes even on pages with text, skips words that are already text (`recognizeArea` in `lib/pdf/ocr.ts`), and OcrStatus then shows what was read, after a page run too (`OcrPage.text`), with a Copy button. `lib/pdf/ocr.ts` renders pages without text as shown and runs tesseract.js (imported dynamically, so it's not in the main bundle); `addInvisibleText` in `pageOps.ts` writes the words into the file as invisible text (render mode 3) through `editPages`, so the text layer, Find, copying, and export need nothing extra. Its worker, engine, and language data (one `@tesseract.js-data/<code>` package per language) are served from `ocr/` by the `ocrFiles` plugin in `vite.config.ts`, kept out of the PWA precache and cached on first use; never load them from a CDN.

Several signatures can be saved (drawn, typed, or uploaded — `SignatureCreator`, `lib/signature/create.ts`); every `PlacedSignature` has a `signatureId`, and export takes a `signatureFor` lookup rather than one image.

Tools are mutually exclusive: turning one on turns the others off, and Escape or Move returns to the default. Every tool is listed once in `TOOL_MODES` (`stores/tools.ts`): `activateTool`, `toggleTool`, `turnOffTools`, and `activeTool` serve the toolbar (ToolButton), Escape, the options panel, and the text-recognition area, so a new tool is added there (and to PDFViewer's hover/pan checks). The Signature tool is the exception in PDFViewer: it leaves the canvas in Move behavior, so it isn't in those checks.

Future:

- Snap to page edges

---

## Export

When Export PDF is pressed:

1. Generate a protected signature.
2. Apply visible watermark.
3. Embed invisible watermark.
4. Insert the signature into the PDF.
5. Download:

original_filename_signed.pdf (original_filename_edited.pdf when no signature was placed; `exportFileName` in `lib/pdf/export.ts`)

Also available: save compressed (`lib/pdf/compress.ts`: re-encodes images as smaller JPEGs at a `CompressionLevel`, low / medium / high, the last one used persisted as `compressionLevel`, deflates raw streams; runs on the exported bytes, with copy-locking applied after it; its `onProgress`, like `exportPagesAsZip` / `exportAllAsZip`'s, feeds ExportButton's progress note under Save), save as Word (`lib/pdf/docx.ts`, imported dynamically: runs on the exported bytes like the page images; rebuilds lines, paragraphs, headings, alignment, and tab stops from pdf.js text positions, cuts pictures from the rendered page by following the operator list's transforms, adds form field values as text, one section per page; its layout code, shared with Markdown, is `lib/pdf/textLayout.ts`), save as Markdown (MarkdownExport, a preview opened through `stores/markdownExport.ts` from the Save menu or the thumbnail menu's "Save page as", with a page range and keep-formatting toggle, persisted as `markdownFormatting`; `lib/pdf/markdown.ts` reads every page of the exported bytes once, without page numbers, header/footer, or page watermark, drops lines that repeat at the top or bottom of pages and page numbers, turns simple tables into Markdown tables (`lib/pdf/tables.ts`: strict, from positions; wrapped or merged cells stay text), ranks heading styles across the document, and writes any page choice from that; saves or copies), save all images (`lib/pdf/embeddedImages.ts`: works on the file as opened, not the export; `paintedImages` follows the operator list's transforms, shared with docx; plain RGB/gray JPEGs are copied from the file's stream via pdf-lib, matched by stored size, everything else is pdf.js's decoded image as PNG; repeats across pages saved once; pictures under a redaction box skipped; the same module gives the page menu's Save image / Copy image for the picture under the pointer, found on the first right-click, not with every render), save every page as a PNG or JPG (ZIP; `lib/pdf/pageImages.ts` on the exported bytes, without comments, like the thumbnail menu's "Save page as"), save the current page only, each page as a separate PDF (ZIP; `exportPagesAsZip` draws everything once with `finishDocument`, then splits the pages off with `savePages`), all documents (ZIP), merge documents in a chosen order, and print. Optional: strip embedded JavaScript, lock copying, require a password to open (`lib/pdf/password.ts`: `applyProtection`, the last step before saving; the password lives in `stores/exportOptions.ts`, memory only). Load PDFs for editing with `loadEditablePdf` (it decrypts permission-only encryption); a PDF that needs a password to open is unlocked by UnlockPdf (shown by PDFPages, the front-page file list, and VerifyResults), which swaps in a decrypted copy via `editorStore.unlockDocument`.

Markdown files can be added wherever a PDF can (`DOCUMENT_ACCEPT` and `toPdfFiles` in `lib/pdf/importFiles.ts`): `lib/pdf/fromMarkdown.ts`, imported dynamically with its parser `marked`, draws them into a new A4 PDF with the standard fonts, so everything after that sees only a PDF. Images are never fetched (alt text instead), and characters the fonts lack become "?" with a warning.

Files can also come from Google Drive (DriveButton: below the upload card, "+ From Google Drive" in the added-files list, and an icon beside the toolbar's add tab; `lib/cloud/googleDrive.ts`). Google's sign-in and picker scripts load only when the user reaches for the button, the token uses the `drive.file` scope and stays in memory, and files download straight from Google into the browser, then go through the same path as files from the computer. The credentials are build-time `VITE_GOOGLE_*` values in `.env` (see `.env.example`); without them the buttons are hidden. For now the buttons are also switched off by `DRIVE_ENABLED` in `googleDrive.ts`, until the picker accepts the API key.

Every save of an open document goes through `exportDocument` (`stores/exportDocument.ts`: the current settings, then `documentExportParams` in `lib/pdf/export.ts`, which lists everything placed on the document), with overrides for that save (a page range, no comments, a password); a new document field to export is added there once.

Every export embeds a small verification record in the PDF metadata (`lib/pdf/verification.ts`). A document gets a new id each time it's opened, so the record also keeps `earlierTags`: the starts of the ids it had in earlier saves and of documents combined into it (`carryEarlierTags`). Anything new that copies pages between PDFs must call it, or Verify will say their signatures were made for another document.

Open PDFs with pdf-lib only through `loadEditablePdf` (`lib/pdf/loadEditable.ts`, no pdf.js, so workers can use it), never `PDFDocument.load`: it works around pdf-lib losing the metadata of decrypted files and leaving them unreadable to itself once saved.

Placed items stay editable across a save (`lib/pdf/editableItems.ts`, on unless `keepItemsEditable` is off): export draws each text box, shape, and image into a content stream of its own (`EditableItemRecorder.begin` / `end` around the drawing; `drawShapes` / `drawImages` take the recorder) and the page dictionary's `/RayPDFItems` holds a record per item (JSON settings at scale 1, the stream, the image XObject, the resources it added), with an Info marker so opening checks pdf.js metadata before parsing. `restorePlacedItems` in the editor store (on load, add, and unlock) lifts them back off: the streams leave the page, unused resources and unreachable objects are dropped, and the stripped file becomes the document as opened. Signatures are always flattened, never recorded (a deliberate product decision: a signed document's signature must not be editable); signature records from older saves are dropped on opening, leaving the drawing. Records that can't come back stay for a later try. Pages copied into a new document need `markEditableItems`. A new placeable kind needs a case in `restoreRecord` and in `SCALED_FIELDS` (`stores/editorTypes.ts`, shared with the editor's zoom).

---

# Visible Watermark

Visible watermark is part of the signature image.

Never draw the watermark directly onto the PDF. (This is the signature's watermark. The Watermark tool's page watermark is a separate feature and is drawn onto the pages on purpose.)

The protected signature should become a single image.

Goals:

- Harder to reuse after screenshot.
- Harder to crop cleanly.
- Still professional.
- Minimal visual distraction.

Watermark examples:

- Signer name
- Document name
- Document ID
- Date
- Timestamp
- Unique identifier

`stores/watermark.ts` starts it with the document's name and the date & time (`includeDocumentName`, `includeTimestamp`; `neverSetUp` leaves a text someone already wrote alone). The name is filled in per document: `documentExportParams` on export, PDFViewer for screenshots, SignatureWatermark for both previews (the panel's and the page's). `fitWatermarkSize` keeps the longest line inside the signature, in the previews and the export alike.

Opacity should be configurable.

---

# Invisible Watermark

`lib/watermark/invisible.ts`: DCT patterns in the paper of the signature image, pixels in, pixels out, completely independent from the visible watermark and replaceable. The payload is the first 48 bits of the document ID (`documentTag`) and the time to the minute; a signer's name doesn't fit. `protectSignature` (`protect.ts`) puts both watermarks on for export, always, with no setting. `findSignatureMarks` (`lib/pdf/signatureMarks.ts`) reads it from every picture on a PDF's pages for VerifyResults, and SignatureCreator reads it from an uploaded signature (`readFileMark`) to warn, never block, when that was copied from a signed PDF; both go through `read.ts`.

It survives Save compressed for typed, drawn, and flat scanned signatures; a large photo can lose it at High. It doesn't survive a background cleaned to white, and it's a hint, not proof: never claim it shows the pages are unedited. `findInvisible` (screenshots) isn't used by the app yet.

---

# Local Storage

Save the latest signature in IndexedDB.

Do not use localStorage for image data. Small preferences (watermark settings, export options, theme) use localStorage via `lib/utils/persist.ts`.

Users should never need to upload their signature every time they use RayPDF.

---

# Code Structure

components/

- UploadCard, FeatureGrid (front-page feature showcase, one row per feature, drawings in FeatureIllustration; they play once while their row is hovered, using the `fi-*` classes in `app.css`, and must end on their resting frame), Faq, WatermarkIllustration, SignatureCreator, SearchBar
- EditorView (the whole editor and its shortcuts; App loads it, and VerifyResults, with a dynamic `import()` so the front page stays small. App fetches it ahead once the browser is idle. Keep the front page's imports free of pdf-lib and pdf.js: modules that need them load on first use, like `pageOps` and `editableItems` in the editor store and `loader` in docCache; what the stores need from `loader` without pdf.js is in `basics.ts`)
- PDFPages (the scrolling page column), PDFViewer (one page), PageSidebar, PageThumbnail
- page/ (the layers PDFViewer is built from. Each page's own selection is a `PageSelection` (`pageContext.svelte.ts`), which PDFViewer creates and hands to its layers through `setPageContext` with `canvasRect()` and the note/text editors `CommentEditing` / `TextEditing`; text boxes and shapes keep their selection in stores (`selectedTextId`, `selectedShapeId`) for the tool panel. Item layers: SignatureLayer (box maths and shared actions in `signatureActions.ts`), RedactionLayer, TextBoxLayer, CommentLayer, HighlightLayer (with MarkupOptionsBar), ImageLayer, ShapeLayer. A layer's own drag must keep its item's data attribute (`data-placed-*`, `data-redaction`), which PDFViewer's click-outside, hover-select, and menu code look for. Page decorations: WatermarkPreview, PageLabelsPreview, PageLinks, PageFormFields, AreaDragOverlay for Screenshot and Recognize text in an area, SelectionMarkupBar. Box move/resize maths: `lib/utils/boxGeometry.ts`)
- HeadingList (the sidebar's headings view)
- DocumentTabs, DocumentThumbnail, Toolbar
- FloatingControls (the bottom toolbar)
- ToolPanel, SignaturePanel, toolOptions/ (PanelHeader, RedactOptions, TextOptions, CommentOptions, SelectOptions, ObjectSelectOptions, ScreenshotOptions, PageTextOptions, PageNumberOptions, HeaderFooterOptions, PageWatermarkOptions, ShapeOptions, CropOptions, ImageOptions)
- ExportButton, SaveOptions, MergeOrderDialog, MarkdownExport
- VerifyResults (the Verify choice on the front page; checks every added PDF in place)
- SignatureWatermark (the visible watermark previewed over a signature)
- ThemeToggle, FullscreenToggle, UpdateToast, DownloadToast (every download goes through `downloadBlob` in `lib/utils/download.ts`, which shows it)
- PlacedBox (a movable, resizable item on a page: shapes, images), ItemSelection (several items selected together), ShapeGraphic, CropOverlay, UnlockPdf, OcrStatus
- ContextMenu (reusable right-click menu; used by PageSidebar and PDFViewer, icons in `lib/utils/menuIcons.ts`). Where the app has no menu, none shows: App blocks the browser's own everywhere. TextFieldMenu (mounted by App before anything else, so its window listeners run first) gives every text field Cut, Copy, Paste, and Select all through ContextMenu's `keepFocus` mode: the field never loses focus, since a text box or comment commits on blur (`lib/utils/textField.ts`)

lib/

- pdf/ — loader, basics, docCache, export, editableItems, compress, textLayout, docx, markdown, embeddedImages, pageImages, pageNumbers, headerFooter, pageWatermark, contentBounds, password, shapes, forms, highlight, fontInfo, headings, search, ocr, pageOps, redact, sanitize, placement, screenshot, textLayer, textRender, verification, signatureMarks, loadEditable
- watermark/ — visible and invisible watermark, protect (both, for export)
- signature/ — IndexedDB storage (several signatures), sizing, drawn/typed creation
- utils/ — persist, modal (focus, Tab, and Escape for every `role="dialog"`), fileValidation, pageRange, portal, tooltip, wheelRange, arrange, visibleCenter, menuIcons, breather (lets the browser draw during long work), nearView (which items of a long list are near the view)

stores/

- editor.ts — the editor store: documents, placements, page order (re-exports editorTypes.ts, the document model; editorGeometry.ts holds zoom and page geometry, editorHistory.ts the per-document undo/redo). Every item list is edited through the same `addItem` / `updateItem` / `removeItem` / `setListForDocument` helpers
- one small store per tool or preference (redact, textTool, commentTool, textSelect, screenshotTool, pageNumbersTool, pageWatermarkTool, shapeTool, cropTool, images, ocr, clickToPlace, watermark, exportOptions, layout, theme, …)

---

# Development Roadmap

## MVP — done

- Upload PDF
- Upload Signature
- Save Signature
- Drag Signature
- Resize Signature
- Export PDF

## Version 0.2 — done

- Visible watermark customization

## Version 0.3 — done

- Invisible watermark

## Version 0.4 — done

- Verification page (reads the metadata record and the signatures' invisible watermarks)

## Later

- Reading the invisible watermark from a screenshot

---

# Workflow

- Run `npm run check` before committing. Two errors in `lib/pdf/loader.ts` and `lib/pdf/redact.ts` (`'canvas' does not exist in type 'RenderParameters'`) are known and pre-existing.
- After each change: commit, `git push`, then `npm run deploy`.
- Keep README.md's feature list in sync when adding or changing user-facing features.

---

# Coding Guidelines

- TypeScript strict mode.
- Prefer reusable components.
- Separate UI from business logic.
- Keep components small.
- Avoid unnecessary dependencies.
- Write readable and maintainable code.
- Optimize for GitHub Pages deployment.
- In components, an $effect or expensive $derived reads store fields through a $derived of that field (const renderScale = $derived($editorStore.renderScale)), never $editorStore.x / $activeDocument.x directly: those subscribe to the whole store, which changes on every edit, each step of a drag included. Per-page item lists keep their identity with pageFilter (lib/utils/stableList.ts).

---

# UI Guidelines

Prefer a clean and minimal interface.

Large upload targets.

Smooth animations.

Minimal toolbar.

Generous whitespace.

Responsive layout.

Dark mode support.

Small gray text is `text-neutral-500 dark:text-neutral-400` on white and `text-neutral-600` on gray; anything lighter is too faint to read. A file picker is a button that clicks a hidden input, not a `<label>`, which the keyboard can't reach.

---

# Out of Scope

Do not implement:

- User accounts
- Authentication
- Cloud synchronization
- Online storage
- Server-side processing

Everything must work entirely offline after the application is loaded.
