const PDFJS_VERSION = "3.11.174";
const REVIEW_STORAGE_PREFIX = "easy-reviewer:review:v1:";
const LAST_PAPER_KEY = "easy-reviewer:last-paper-key:v1";
const DB_NAME = "easy-reviewer-db";
const DB_VERSION = 1;
const PAPER_STORE = "papers";
const MIN_SCALE = 0.55;
const MAX_SCALE = 2.6;
const SCALE_STEP = 0.15;

const state = {
  pdfDoc: null,
  fileName: "",
  fileSize: 0,
  fileLastModified: 0,
  paperKey: "",
  paperTitle: "",
  sections: [],
  annotations: [],
  pendingSelection: null,
  nextSectionNumber: 1,
  nextAnnotationNumber: 1,
  renderToken: 0,
  scale: 1,
  restoredReview: false,
};

const els = {
  pdfInput: document.querySelector("#pdfInput"),
  redetectBtn: document.querySelector("#redetectBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  addSectionBtn: document.querySelector("#addSectionBtn"),
  zoomOutBtn: document.querySelector("#zoomOutBtn"),
  fitWidthBtn: document.querySelector("#fitWidthBtn"),
  zoomInBtn: document.querySelector("#zoomInBtn"),
  zoomLabel: document.querySelector("#zoomLabel"),
  paperMeta: document.querySelector("#paperMeta"),
  viewer: document.querySelector("#viewer"),
  emptyState: document.querySelector("#emptyState"),
  sectionsList: document.querySelector("#sectionsList"),
  annotationsList: document.querySelector("#annotationsList"),
  annotationCount: document.querySelector("#annotationCount"),
  popover: document.querySelector("#annotationPopover"),
  selectionPreview: document.querySelector("#selectionPreview"),
  commentInput: document.querySelector("#commentInput"),
  typeInput: document.querySelector("#typeInput"),
  sectionInput: document.querySelector("#sectionInput"),
  saveAnnotationBtn: document.querySelector("#saveAnnotationBtn"),
  cancelAnnotationBtn: document.querySelector("#cancelAnnotationBtn"),
  exportDialog: document.querySelector("#exportDialog"),
  exportOutput: document.querySelector("#exportOutput"),
  copyExportBtn: document.querySelector("#copyExportBtn"),
  downloadExportBtn: document.querySelector("#downloadExportBtn"),
};

const headingTitles = new Map([
  ["abstract", "Abstract"],
  ["introduction", "Introduction"],
  ["background", "Background"],
  ["related work", "Related Work"],
  ["preliminaries", "Preliminaries"],
  ["problem formulation", "Problem Formulation"],
  ["method", "Method"],
  ["methods", "Methods"],
  ["methodology", "Methodology"],
  ["approach", "Approach"],
  ["model", "Model"],
  ["experiments", "Experiments"],
  ["experimental setup", "Experimental Setup"],
  ["evaluation", "Evaluation"],
  ["results", "Results"],
  ["analysis", "Analysis"],
  ["discussion", "Discussion"],
  ["limitations", "Limitations"],
  ["conclusion", "Conclusion"],
  ["conclusions", "Conclusion"],
  ["acknowledgements", "Acknowledgements"],
  ["acknowledgments", "Acknowledgements"],
  ["references", "References"],
]);

init();

function init() {
  if (!window.pdfjsLib) {
    setReaderStatus("PDF.js did not load. Check your network connection and reload this page.");
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc =
    `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;

  els.pdfInput.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) loadPdfFile(file);
  });
  els.redetectBtn.addEventListener("click", redetectSections);
  els.addSectionBtn.addEventListener("click", addSectionAtVisiblePage);
  els.exportBtn.addEventListener("click", openExportDialog);
  els.zoomOutBtn.addEventListener("click", () => setScale(state.scale - SCALE_STEP));
  els.zoomInBtn.addEventListener("click", () => setScale(state.scale + SCALE_STEP));
  els.fitWidthBtn.addEventListener("click", fitWidth);
  els.saveAnnotationBtn.addEventListener("click", savePendingAnnotation);
  els.cancelAnnotationBtn.addEventListener("click", clearPendingSelection);
  els.copyExportBtn.addEventListener("click", copyExport);
  els.downloadExportBtn.addEventListener("click", downloadExport);

  els.viewer.addEventListener("mouseup", () => window.setTimeout(readSelection, 0));
  els.viewer.addEventListener("keyup", () => window.setTimeout(readSelection, 0));
  els.viewer.addEventListener("mousedown", (event) => {
    const textLayer = event.target.closest?.(".textLayer");
    if (textLayer) textLayer.classList.add("selecting");
  });
  document.addEventListener("mouseup", () => {
    document.querySelectorAll(".textLayer.selecting").forEach((layer) => {
      layer.classList.remove("selecting");
    });
  });

  const readerArea = document.querySelector(".reader-area");
  readerArea.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  readerArea.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = [...event.dataTransfer.files].find((item) => item.type === "application/pdf");
    if (file) loadPdfFile(file);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.popover.hidden) {
      clearPendingSelection();
    }
  });

  renderSections();
  renderAnnotations();
  updateZoomControls();
  restoreLastPaper();
}

async function loadPdfFile(file) {
  const metadata = {
    name: file.name,
    size: file.size,
    lastModified: file.lastModified || 0,
    paperKey: paperKeyForFile(file),
  };

  await persistPaperBlob(file, metadata).catch((error) => {
    console.warn("Could not persist PDF blob", error);
  });
  await loadPdfSource(file, metadata);
}

async function loadPdfSource(blob, metadata) {
  resetForNewPdf(metadata);
  setReaderStatus(`Loading ${metadata.name}...`);

  try {
    const data = await blob.arrayBuffer();
    state.pdfDoc = await pdfjsLib.getDocument({ data }).promise;
    state.sections = [createSection("Document", 1)];
    updateToolbarState();
    renderSections();
    els.paperMeta.textContent = `${metadata.name} - ${state.pdfDoc.numPages} pages`;

    const savedReview = loadReviewState();
    if (savedReview) {
      restoreReviewState(savedReview);
    } else {
      await fitWidth({ render: false, persist: false });
      setReaderStatus("Detecting major sections...");
      const detectedSections = await detectSections(state.pdfDoc);
      replaceSections(detectedSections, { persist: false });
    }

    setReaderStatus("Rendering pages...");
    await renderPdfPages();
    els.emptyState.hidden = true;
    updatePaperMeta();
    saveReviewState();
  } catch (error) {
    console.error(error);
    setReaderStatus(`Could not load this PDF: ${error.message || String(error)}`);
    els.paperMeta.textContent = "Load failed.";
  }
}

function resetForNewPdf(metadata) {
  state.pdfDoc = null;
  state.fileName = metadata.name;
  state.fileSize = metadata.size || 0;
  state.fileLastModified = metadata.lastModified || 0;
  state.paperKey = metadata.paperKey || paperKeyForMetadata(metadata);
  state.paperTitle = metadata.name.replace(/\.pdf$/i, "");
  state.sections = [];
  state.annotations = [];
  state.pendingSelection = null;
  state.nextSectionNumber = 1;
  state.nextAnnotationNumber = 1;
  state.renderToken += 1;
  state.scale = 1;
  state.restoredReview = false;
  els.viewer.innerHTML = "";
  els.emptyState.hidden = true;
  hidePopover();
  updateToolbarState();
  updateZoomControls();
  renderSections();
  renderAnnotations();
}

function updatePaperMeta() {
  if (!state.pdfDoc) {
    els.paperMeta.textContent = "Load a PDF to start annotating.";
    return;
  }

  const noteText = `${state.annotations.length} ${state.annotations.length === 1 ? "note" : "notes"}`;
  const restoredText = state.restoredReview ? " restored" : "";
  els.paperMeta.textContent = `${state.fileName} - ${state.pdfDoc.numPages} pages - ${noteText}${restoredText}`;
}

function paperKeyForFile(file) {
  return paperKeyForMetadata({
    name: file.name,
    size: file.size,
    lastModified: file.lastModified || 0,
  });
}

function paperKeyForMetadata(metadata) {
  return `${encodeURIComponent(metadata.name || "paper")}:${metadata.size || 0}:${metadata.lastModified || 0}`;
}

function reviewStorageKey() {
  return `${REVIEW_STORAGE_PREFIX}${state.paperKey}`;
}

function saveReviewState() {
  if (!state.paperKey || !state.pdfDoc) return;

  const review = {
    version: 1,
    fileName: state.fileName,
    fileSize: state.fileSize,
    fileLastModified: state.fileLastModified,
    paperTitle: state.paperTitle,
    sections: state.sections,
    annotations: state.annotations,
    nextSectionNumber: state.nextSectionNumber,
    nextAnnotationNumber: state.nextAnnotationNumber,
    scale: state.scale,
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(reviewStorageKey(), JSON.stringify(review));
    localStorage.setItem(LAST_PAPER_KEY, state.paperKey);
  } catch (error) {
    console.warn("Could not save review state", error);
  }
}

function loadReviewState() {
  if (!state.paperKey) return null;

  try {
    const raw = localStorage.getItem(reviewStorageKey());
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn("Could not load review state", error);
    return null;
  }
}

function restoreReviewState(savedReview) {
  state.paperTitle = savedReview.paperTitle || state.paperTitle;
  state.nextSectionNumber = Number(savedReview.nextSectionNumber) || 1;
  state.nextAnnotationNumber = Number(savedReview.nextAnnotationNumber) || 1;
  state.sections = normalizeSections(Array.isArray(savedReview.sections) ? savedReview.sections : []);
  state.annotations = Array.isArray(savedReview.annotations) ? savedReview.annotations : [];
  state.scale = clamp(Number(savedReview.scale) || state.scale, MIN_SCALE, MAX_SCALE);
  state.restoredReview = true;

  const largestSectionId = largestNumericSuffix(state.sections, "sec-");
  const largestAnnotationId = largestNumericSuffix(state.annotations, "ann-");
  state.nextSectionNumber = Math.max(state.nextSectionNumber, largestSectionId + 1);
  state.nextAnnotationNumber = Math.max(state.nextAnnotationNumber, largestAnnotationId + 1);

  renderSections();
  renderAnnotations();
  updateZoomControls();
}

function largestNumericSuffix(items, prefix) {
  return items.reduce((largest, item) => {
    const id = String(item.id || "");
    if (!id.startsWith(prefix)) return largest;
    const value = Number(id.slice(prefix.length));
    return Number.isFinite(value) ? Math.max(largest, value) : largest;
  }, 0);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB is not available."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PAPER_STORE)) {
        db.createObjectStore(PAPER_STORE, { keyPath: "paperKey" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function persistPaperBlob(blob, metadata) {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(PAPER_STORE, "readwrite");
    transaction.objectStore(PAPER_STORE).put({
      ...metadata,
      blob,
      updatedAt: new Date().toISOString(),
    });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
  localStorage.setItem(LAST_PAPER_KEY, metadata.paperKey);
}

async function getPersistedPaper(paperKey) {
  const db = await openDatabase();
  const record = await new Promise((resolve, reject) => {
    const transaction = db.transaction(PAPER_STORE, "readonly");
    const request = transaction.objectStore(PAPER_STORE).get(paperKey);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return record;
}

async function restoreLastPaper() {
  const paperKey = localStorage.getItem(LAST_PAPER_KEY);
  if (!paperKey || state.pdfDoc) return;

  try {
    const record = await getPersistedPaper(paperKey);
    if (!record?.blob) return;
    setReaderStatus(`Restoring ${record.name}...`);
    await loadPdfSource(record.blob, record);
  } catch (error) {
    console.warn("Could not restore last paper", error);
  }
}

function updateToolbarState() {
  const hasPdf = Boolean(state.pdfDoc);
  els.redetectBtn.disabled = !hasPdf;
  els.addSectionBtn.disabled = !hasPdf;
  els.exportBtn.disabled = !hasPdf;
  els.zoomOutBtn.disabled = !hasPdf || state.scale <= MIN_SCALE;
  els.zoomInBtn.disabled = !hasPdf || state.scale >= MAX_SCALE;
  els.fitWidthBtn.disabled = !hasPdf;
  updateZoomControls();
}

function updateZoomControls() {
  els.zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;
  const hasPdf = Boolean(state.pdfDoc);
  els.zoomOutBtn.disabled = !hasPdf || state.scale <= MIN_SCALE;
  els.zoomInBtn.disabled = !hasPdf || state.scale >= MAX_SCALE;
  els.fitWidthBtn.disabled = !hasPdf;
}

async function setScale(nextScale, options = {}) {
  if (!state.pdfDoc) return;

  const { persist = true } = options;
  state.scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  updateZoomControls();
  clearPendingSelection();
  await renderPdfPages();
  if (persist) saveReviewState();
}

async function fitWidth(options = {}) {
  if (!state.pdfDoc) return;

  const { render = true, persist = true } = options;
  const readerArea = document.querySelector(".reader-area");
  const firstPage = await state.pdfDoc.getPage(1);
  const viewport = firstPage.getViewport({ scale: 1 });
  const availableWidth = Math.max(320, readerArea.clientWidth - 64);
  state.scale = clamp(availableWidth / viewport.width, MIN_SCALE, MAX_SCALE);
  updateZoomControls();

  if (render) {
    clearPendingSelection();
    await renderPdfPages();
  }
  if (persist) saveReviewState();
}

async function renderPdfPages() {
  if (!state.pdfDoc) return;

  const token = ++state.renderToken;
  els.viewer.innerHTML = "";

  for (let pageNumber = 1; pageNumber <= state.pdfDoc.numPages; pageNumber += 1) {
    if (token !== state.renderToken) return;

    const page = await state.pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: state.scale });
    const pageEl = document.createElement("article");
    pageEl.className = "pdf-page";
    pageEl.dataset.pageNumber = String(pageNumber);
    pageEl.style.width = `${viewport.width}px`;
    pageEl.style.height = `${viewport.height}px`;

    const canvas = document.createElement("canvas");
    canvas.className = "page-canvas";
    const context = canvas.getContext("2d");
    const outputScale = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const highlightLayer = document.createElement("div");
    highlightLayer.className = "highlight-layer";

    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    textLayer.style.setProperty("--scale-factor", String(viewport.scale));

    pageEl.append(canvas, highlightLayer, textLayer);
    els.viewer.append(pageEl);

    await page.render({
      canvasContext: context,
      viewport,
      transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
    }).promise;

    const textContent = await page.getTextContent();
    const textLayerTask = pdfjsLib.renderTextLayer({
      textContentSource: textContent,
      container: textLayer,
      viewport,
      textDivs: [],
      enhanceTextSelection: true,
    });
    await (textLayerTask.promise || textLayerTask);
  }

  renderHighlights();
}

async function detectSections(pdfDoc) {
  const detected = [];
  const seen = new Set();

  for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const lines = extractLines(content);

    for (const line of lines) {
      const title = matchKnownHeading(line.text);
      if (!title) continue;

      const startTopRatio = clamp((viewport.height - line.y) / viewport.height, 0, 1);
      const key = `${title.toLowerCase()}-${pageNumber}-${Math.round(startTopRatio * 100)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      detected.push(createSection(title, pageNumber, startTopRatio));
    }
  }

  const sorted = normalizeSections(detected);
  return sorted.length ? sorted : [createSection("Document", 1)];
}

function extractLines(textContent) {
  const items = textContent.items
    .map((item) => ({
      text: item.str.trim(),
      x: item.transform[4],
      y: item.transform[5],
    }))
    .filter((item) => item.text);

  items.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows = [];
  for (const item of items) {
    const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (row) {
      row.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  return rows.map((row) => ({
    y: row.y,
    text: normalizeWhitespace(row.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(" ")),
  }));
}

function matchKnownHeading(rawText) {
  if (!rawText) return null;
  if (rawText.length > 96) return null;

  let text = rawText
    .replace(/^\s*(\d+(\.\d+)*|[IVXLC]+)\.?\s+/i, "")
    .replace(/[:.]$/, "")
    .trim();

  if (/^appendix\b/i.test(text)) return text.replace(/\s+/g, " ");

  const normalized = text.toLowerCase();
  if (headingTitles.has(normalized)) return headingTitles.get(normalized);
  if (/^references\b/i.test(text)) return "References";
  if (/^related\s+work\b/i.test(text)) return "Related Work";
  if (/^experimental\s+(setup|results)\b/i.test(text)) return text;
  return null;
}

async function redetectSections() {
  if (!state.pdfDoc) return;

  els.redetectBtn.disabled = true;
  els.redetectBtn.textContent = "Detecting...";
  try {
    const detectedSections = await detectSections(state.pdfDoc);
    replaceSections(detectedSections);
  } finally {
    els.redetectBtn.disabled = false;
    els.redetectBtn.textContent = "Detect Sections";
  }
}

function replaceSections(nextSections, options = {}) {
  const { persist = true } = options;
  const oldSectionsById = new Map(state.sections.map((section) => [section.id, section]));
  state.sections = normalizeSections(nextSections);

  for (const annotation of state.annotations) {
    const oldSection = oldSectionsById.get(annotation.sectionId);
    const sameTitle = oldSection
      ? state.sections.find((section) => normalizeKey(section.title) === normalizeKey(oldSection.title))
      : null;
    annotation.sectionId = (sameTitle || sectionForPage(annotation.page)).id;
  }

  renderSections();
  renderAnnotations();
  if (persist) saveReviewState();
}

function normalizeSections(sections) {
  const valid = sections
    .filter((section) => section.title.trim() && Number.isFinite(section.startPage))
    .map((section) => ({
      ...section,
      startPage: clamp(Math.round(section.startPage), 1, state.pdfDoc?.numPages || 9999),
      startTopRatio: Number.isFinite(section.startTopRatio)
        ? clamp(section.startTopRatio, 0, 1)
        : Number.isFinite(section.startTop)
          ? clamp(section.startTop, 0, 1)
          : 0,
    }))
    .sort((a, b) => a.startPage - b.startPage || a.startTopRatio - b.startTopRatio || a.title.localeCompare(b.title));

  if (!valid.length) return [createSection("Document", 1)];

  if (valid[0].startPage > 1) {
    valid.unshift(createSection("Front Matter", 1));
  }

  const deduped = [];
  const seen = new Set();
  for (const section of valid) {
    const key = `${normalizeKey(section.title)}-${section.startPage}-${Math.round(section.startTopRatio * 100)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(section);
  }

  return deduped;
}

function createSection(title, startPage, startTopRatio = 0) {
  const id = `sec-${state.nextSectionNumber}`;
  state.nextSectionNumber += 1;
  return { id, title, startPage, startTopRatio };
}

function renderSections() {
  els.sectionsList.innerHTML = "";

  if (!state.pdfDoc) {
    els.sectionsList.append(statusLine("Sections will appear after a PDF is loaded."));
    return;
  }

  if (!state.sections.length) {
    state.sections = [createSection("Document", 1)];
  }

  for (const section of state.sections) {
    const row = document.createElement("div");
    row.className = "section-row";

    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.value = section.title;
    titleInput.ariaLabel = "Section title";
    titleInput.addEventListener("change", () => {
      section.title = titleInput.value.trim() || "Untitled Section";
      renderSections();
      renderAnnotations();
      saveReviewState();
    });

    const pageInput = document.createElement("input");
    pageInput.type = "number";
    pageInput.min = "1";
    pageInput.max = String(state.pdfDoc.numPages);
    pageInput.value = String(section.startPage);
    pageInput.ariaLabel = "Start page";
    pageInput.addEventListener("change", () => {
      section.startPage = clamp(Number(pageInput.value) || 1, 1, state.pdfDoc.numPages);
      section.startTopRatio = 0;
      state.sections = normalizeSections(state.sections);
      renderSections();
      renderAnnotations();
      saveReviewState();
    });

    const deleteButton = document.createElement("button");
    deleteButton.className = "section-delete";
    deleteButton.type = "button";
    deleteButton.title = "Delete section";
    deleteButton.textContent = "x";
    deleteButton.disabled = state.sections.length <= 1;
    deleteButton.addEventListener("click", () => deleteSection(section.id));

    row.append(titleInput, pageInput, deleteButton);
    els.sectionsList.append(row);
  }
}

function addSectionAtVisiblePage() {
  const page = getVisiblePageNumber();
  state.sections.push(createSection("New Section", page));
  state.sections = normalizeSections(state.sections);
  renderSections();
  renderAnnotations();
  saveReviewState();
}

function deleteSection(sectionId) {
  const section = state.sections.find((item) => item.id === sectionId);
  state.sections = normalizeSections(state.sections.filter((item) => item.id !== sectionId));

  for (const annotation of state.annotations) {
    if (annotation.sectionId === sectionId) {
      annotation.sectionId = sectionForPage(annotation.page).id;
    }
  }

  if (section) renderAnnotations();
  renderSections();
  saveReviewState();
}

function readSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

  const range = selection.getRangeAt(0);
  if (!els.viewer.contains(range.commonAncestorContainer)) return;

  const selectedText = normalizeWhitespace(selection.toString());
  if (selectedText.length < 2) return;

  const rectData = selectionRects(range);
  if (!rectData.rects.length) return;

  const firstPage = rectData.rects[0].page;
  const inferredSection = sectionForPosition(firstPage, rectData.rects[0].topRatio);
  state.pendingSelection = {
    text: selectedText,
    page: firstPage,
    pages: [...new Set(rectData.rects.map((rect) => rect.page))].sort((a, b) => a - b),
    rects: rectData.rects,
  };

  populateSectionSelect(els.sectionInput);
  els.sectionInput.value = inferredSection.id;
  els.typeInput.value = "question";
  els.commentInput.value = "";
  els.selectionPreview.textContent = truncate(selectedText, 600);
  showPopover(rectData.anchorRect);
}

function selectionRects(range) {
  const rawRects = [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 1);
  const rects = [];

  for (const rect of rawRects) {
    const pageEl = pageForClientRect(rect);
    if (!pageEl) continue;

    const pageBounds = pageEl.getBoundingClientRect();
    const page = Number(pageEl.dataset.pageNumber);
    const left = clamp(rect.left - pageBounds.left, 0, pageBounds.width);
    const top = clamp(rect.top - pageBounds.top, 0, pageBounds.height);
    const width = Math.max(1, Math.min(rect.width, pageBounds.width - left));
    const height = Math.max(1, Math.min(rect.height, pageBounds.height - top));
    rects.push({
      page,
      left,
      top,
      width,
      height,
      pageWidth: pageBounds.width,
      pageHeight: pageBounds.height,
      leftRatio: pageBounds.width ? left / pageBounds.width : 0,
      topRatio: pageBounds.height ? top / pageBounds.height : 0,
      widthRatio: pageBounds.width ? width / pageBounds.width : 0,
      heightRatio: pageBounds.height ? height / pageBounds.height : 0,
    });
  }

  return {
    rects: mergeSelectionRects(rects),
    anchorRect: rawRects[rawRects.length - 1],
  };
}

function mergeSelectionRects(rects) {
  const sorted = [...rects].sort((a, b) =>
    a.page - b.page || a.topRatio - b.topRatio || a.leftRatio - b.leftRatio
  );
  const merged = [];

  for (const rect of sorted) {
    const current = merged[merged.length - 1];
    if (!current || current.page !== rect.page || !sameSelectionLine(current, rect)) {
      merged.push({ ...rect });
      continue;
    }

    const left = Math.min(current.leftRatio, rect.leftRatio);
    const top = Math.min(current.topRatio, rect.topRatio);
    const right = Math.max(current.leftRatio + current.widthRatio, rect.leftRatio + rect.widthRatio);
    const bottom = Math.max(current.topRatio + current.heightRatio, rect.topRatio + rect.heightRatio);
    current.leftRatio = left;
    current.topRatio = top;
    current.widthRatio = right - left;
    current.heightRatio = bottom - top;
    current.left = left * current.pageWidth;
    current.top = top * current.pageHeight;
    current.width = current.widthRatio * current.pageWidth;
    current.height = current.heightRatio * current.pageHeight;
  }

  return merged;
}

function sameSelectionLine(a, b) {
  const aMiddle = a.topRatio + a.heightRatio / 2;
  const bMiddle = b.topRatio + b.heightRatio / 2;
  const lineTolerance = Math.max(a.heightRatio, b.heightRatio) * 0.8;
  const gap = b.leftRatio - (a.leftRatio + a.widthRatio);
  return Math.abs(aMiddle - bMiddle) <= lineTolerance && gap <= 0.015;
}

function pageForClientRect(rect) {
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const element = document.elementFromPoint(centerX, centerY);
  const directPage = element?.closest?.(".pdf-page");
  if (directPage) return directPage;

  return [...document.querySelectorAll(".pdf-page")].find((pageEl) => {
    const pageRect = pageEl.getBoundingClientRect();
    return rect.left < pageRect.right && rect.right > pageRect.left && rect.top < pageRect.bottom && rect.bottom > pageRect.top;
  });
}

function showPopover(anchorRect) {
  const width = Math.min(420, window.innerWidth - 24);
  const estimatedHeight = 360;
  const left = clamp(anchorRect.left, 12, window.innerWidth - width - 12);
  const below = anchorRect.bottom + 10;
  const above = anchorRect.top - estimatedHeight - 10;
  const top = below + estimatedHeight < window.innerHeight ? below : Math.max(12, above);

  els.popover.style.left = `${left}px`;
  els.popover.style.top = `${top}px`;
  els.popover.hidden = false;
  els.commentInput.focus();
}

function savePendingAnnotation() {
  if (!state.pendingSelection) return;

  const comment = els.commentInput.value.trim();
  if (!comment) {
    els.commentInput.focus();
    return;
  }

  const selectedSection = state.sections.find((section) => section.id === els.sectionInput.value)
    || sectionForPage(state.pendingSelection.page);
  const annotation = {
    id: `ann-${state.nextAnnotationNumber}`,
    selectedText: state.pendingSelection.text,
    comment,
    type: els.typeInput.value,
    page: state.pendingSelection.page,
    pages: state.pendingSelection.pages,
    rects: state.pendingSelection.rects,
    sectionId: selectedSection.id,
    createdAt: new Date().toISOString(),
  };
  state.nextAnnotationNumber += 1;
  state.annotations.push(annotation);

  clearPendingSelection();
  renderHighlights();
  renderAnnotations();
  saveReviewState();
}

function clearPendingSelection() {
  state.pendingSelection = null;
  hidePopover();
  window.getSelection()?.removeAllRanges();
}

function hidePopover() {
  els.popover.hidden = true;
}

function renderHighlights() {
  document.querySelectorAll(".highlight-layer").forEach((layer) => {
    layer.innerHTML = "";
  });

  for (const annotation of state.annotations) {
    for (const rect of annotation.rects) {
      const pageEl = document.querySelector(`.pdf-page[data-page-number="${rect.page}"]`);
      const layer = pageEl?.querySelector(".highlight-layer");
      if (!layer) continue;

      const currentWidth = pageEl.clientWidth;
      const currentHeight = pageEl.clientHeight;
      const left = Number.isFinite(rect.leftRatio)
        ? rect.leftRatio * currentWidth
        : rect.left * (rect.pageWidth ? currentWidth / rect.pageWidth : 1);
      const top = Number.isFinite(rect.topRatio)
        ? rect.topRatio * currentHeight
        : rect.top * (rect.pageHeight ? currentHeight / rect.pageHeight : 1);
      const width = Number.isFinite(rect.widthRatio)
        ? rect.widthRatio * currentWidth
        : rect.width * (rect.pageWidth ? currentWidth / rect.pageWidth : 1);
      const height = Number.isFinite(rect.heightRatio)
        ? rect.heightRatio * currentHeight
        : rect.height * (rect.pageHeight ? currentHeight / rect.pageHeight : 1);
      const highlight = document.createElement("div");
      highlight.className = "highlight-rect";
      highlight.style.left = `${left}px`;
      highlight.style.top = `${top}px`;
      highlight.style.width = `${width}px`;
      highlight.style.height = `${height}px`;
      layer.append(highlight);
    }
  }
}

function renderAnnotations() {
  els.annotationCount.textContent = `${state.annotations.length} ${state.annotations.length === 1 ? "note" : "notes"}`;
  els.annotationsList.innerHTML = "";
  updatePaperMeta();

  if (!state.pdfDoc) {
    els.annotationsList.append(statusLine("Select text in a loaded PDF to create notes."));
    return;
  }

  if (!state.annotations.length) {
    els.annotationsList.append(statusLine("No annotations yet."));
    return;
  }

  const grouped = new Map();
  for (const section of state.sections) grouped.set(section.id, []);

  for (const annotation of state.annotations) {
    const section = state.sections.find((item) => item.id === annotation.sectionId) || sectionForPage(annotation.page);
    annotation.sectionId = section.id;
    grouped.get(section.id).push(annotation);
  }

  for (const section of state.sections) {
    const annotations = grouped.get(section.id).sort((a, b) => a.page - b.page || a.id.localeCompare(b.id));
    if (!annotations.length) continue;

    const group = document.createElement("section");
    group.className = "annotation-group";

    const heading = document.createElement("h3");
    heading.textContent = section.title;
    group.append(heading);

    for (const annotation of annotations) {
      group.append(annotationCard(annotation));
    }

    els.annotationsList.append(group);
  }
}

function annotationCard(annotation) {
  const card = document.createElement("article");
  card.className = "annotation-card";

  const meta = document.createElement("div");
  meta.className = "annotation-meta";
  const type = document.createElement("span");
  type.className = "pill";
  type.textContent = labelForType(annotation.type);
  const pages = document.createElement("span");
  pages.textContent = `Page ${annotation.pages.join(", ")}`;
  meta.append(type, pages);

  const quote = document.createElement("blockquote");
  quote.className = "annotation-quote";
  quote.textContent = truncate(annotation.selectedText, 240);

  const comment = document.createElement("p");
  comment.className = "annotation-comment";
  comment.textContent = annotation.comment;

  const controls = document.createElement("div");
  controls.className = "annotation-controls";
  const sectionSelect = document.createElement("select");
  populateSectionSelect(sectionSelect);
  sectionSelect.value = annotation.sectionId;
  sectionSelect.addEventListener("change", () => {
    annotation.sectionId = sectionSelect.value;
    renderAnnotations();
    saveReviewState();
  });

  const deleteButton = document.createElement("button");
  deleteButton.className = "small-danger";
  deleteButton.type = "button";
  deleteButton.textContent = "Delete";
  deleteButton.addEventListener("click", () => {
    state.annotations = state.annotations.filter((item) => item.id !== annotation.id);
    renderHighlights();
    renderAnnotations();
    saveReviewState();
  });

  controls.append(sectionSelect, deleteButton);
  card.append(meta, quote, comment, controls);
  return card;
}

function populateSectionSelect(select) {
  select.innerHTML = "";
  for (const section of state.sections) {
    const option = document.createElement("option");
    option.value = section.id;
    option.textContent = section.title;
    select.append(option);
  }
}

function sectionForPage(pageNumber) {
  return sectionForPosition(pageNumber, null);
}

function sectionForPosition(pageNumber, topRatio) {
  if (!state.sections.length) return createSection("Document", 1);

  const sorted = [...state.sections].sort((a, b) => a.startPage - b.startPage || a.startTopRatio - b.startTopRatio);
  let match = sorted[0];
  for (const section of sorted) {
    if (section.startPage < pageNumber) {
      match = section;
    } else if (section.startPage === pageNumber && (topRatio === null || section.startTopRatio <= topRatio)) {
      match = section;
    }
  }
  return match;
}

function openExportDialog() {
  els.exportOutput.value = generateMarkdown();
  if (typeof els.exportDialog.showModal === "function") {
    els.exportDialog.showModal();
  } else {
    window.alert(els.exportOutput.value);
  }
}

function generateMarkdown() {
  const lines = [
    `# Review Notes: ${state.paperTitle || "Untitled Paper"}`,
    "",
    `Source: ${state.fileName || "PDF"}`,
    `Exported: ${new Date().toISOString()}`,
    "",
  ];

  const grouped = new Map();
  for (const section of state.sections) grouped.set(section.id, []);
  for (const annotation of state.annotations) {
    const section = state.sections.find((item) => item.id === annotation.sectionId) || sectionForPage(annotation.page);
    grouped.get(section.id).push(annotation);
  }

  let wroteAny = false;
  for (const section of state.sections) {
    const annotations = grouped.get(section.id).sort((a, b) => a.page - b.page || a.id.localeCompare(b.id));
    if (!annotations.length) continue;
    wroteAny = true;

    lines.push(`## ${section.title}`, "");
    for (const annotation of annotations) {
      lines.push(`### Page ${annotation.pages.join(", ")} - ${labelForType(annotation.type)}`, "");
      lines.push(markdownQuote(annotation.selectedText), "");
      lines.push(annotation.comment, "");
    }
  }

  if (!wroteAny) {
    lines.push("_No annotations yet._", "");
  }

  return `${lines.join("\n").trim()}\n`;
}

async function copyExport() {
  const markdown = els.exportOutput.value;
  try {
    await navigator.clipboard.writeText(markdown);
    els.copyExportBtn.textContent = "Copied";
    window.setTimeout(() => {
      els.copyExportBtn.textContent = "Copy";
    }, 1200);
  } catch {
    els.exportOutput.select();
    document.execCommand("copy");
  }
}

function downloadExport() {
  const blob = new Blob([els.exportOutput.value], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slugify(state.paperTitle || "review-notes")}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function getVisiblePageNumber() {
  const pages = [...document.querySelectorAll(".pdf-page")];
  if (!pages.length) return 1;

  const viewportMiddle = window.innerHeight / 2;
  let bestPage = pages[0];
  let bestDistance = Infinity;

  for (const page of pages) {
    const rect = page.getBoundingClientRect();
    const distance = Math.abs(rect.top + rect.height / 2 - viewportMiddle);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestPage = page;
    }
  }

  return Number(bestPage.dataset.pageNumber) || 1;
}

function setReaderStatus(message) {
  els.emptyState.hidden = true;
  els.viewer.innerHTML = "";
  els.viewer.append(statusLine(message));
}

function statusLine(message) {
  const line = document.createElement("div");
  line.className = "status-line";
  line.textContent = message;
  return line;
}

function normalizeWhitespace(value) {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeKey(value) {
  return normalizeWhitespace(value).toLowerCase();
}

function truncate(value, length) {
  return value.length <= length ? value : `${value.slice(0, length - 1)}...`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function labelForType(type) {
  return {
    question: "Question",
    concern: "Concern",
    strength: "Strength",
    note: "Note",
  }[type] || "Note";
}

function markdownQuote(text) {
  return text
    .split(/\n+/)
    .map((line) => `> ${line}`)
    .join("\n");
}

function slugify(value) {
  return normalizeKey(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    || "review-notes";
}
