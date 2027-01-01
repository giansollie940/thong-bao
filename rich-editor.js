(() => {
  "use strict";

  const sourceBlocks = new Set((
    "article section nav div p hr h2 h3 h4 h5 ul ol li blockquote details summary " +
    "figure figcaption table caption thead tbody tfoot tr th td pre style"
  ).split(" "));

  function formatHtmlSource(clean) {
    const template = document.createElement("template");
    template.innerHTML = clean;

    // Giữ cách xuống dòng đã có. Một khoảng trắng giữa hai khối chỉ cần một dòng mới.
    function breakBefore(parent, node, depth) {
      const left = node ? node.previousSibling : parent.lastChild;
      if (/\n[\t ]*$/.test(left?.nodeValue || "") ||
          /^[\t ]*\n/.test(node?.nodeValue || "")) return;
      const separator = "\n" + "  ".repeat(depth);
      if (left?.nodeType === Node.TEXT_NODE && /^[\t ]+$/.test(left.data)) {
        left.data = separator;
      } else {
        parent.insertBefore(document.createTextNode(separator), node);
      }
    }

    function formatChildren(parent, depth) {
      const nested = parent !== template.content;
      let previous = null;
      for (const node of [...parent.childNodes]) {
        if (node.nodeType === Node.TEXT_NODE && /^[\t\n\r ]*$/.test(node.data)) continue;
        const block = sourceBlocks.has(node.localName);
        if ((block && (nested || previous)) || sourceBlocks.has(previous?.localName)) {
          breakBefore(parent, node, depth);
        } else if (previous?.localName === "br") {
          breakBefore(parent, node, Math.max(0, depth - 1));
        }

        if (node.childElementCount && !node.matches("pre, code, kbd, style") &&
            !node.style.whiteSpace) {
          formatChildren(node, depth + 1);
        }
        previous = node;
      }
      if (nested && sourceBlocks.has(previous?.localName)) {
        breakBefore(parent, null, depth - 1);
      }
    }

    formatChildren(template.content, 0);
    return template.innerHTML;
  }

  // onImagePaste(file) tải ảnh lên và trả về địa chỉ ảnh; không truyền thì dán ảnh như cũ.
  function create({ root, renderer, onToast = () => {}, onImagePaste = null } = {}) {
    if (!root || !renderer) {
      throw new Error("Thiếu root hoặc content renderer.");
    }

    const visual = root.querySelector("#announcement-visual-editor");
    const source = root.querySelector("#announcement-content");
    const toolbar = root.querySelector("#announcement-format-toolbar");
    const status = root.querySelector("#announcement-editor-status");
    const counter = root.querySelector("#announcement-editor-count");
    const lineNumbers = root.querySelector("#announcement-html-lines");
    const tabs = [...root.querySelectorAll("[data-editor-view]")];
    const panels = [...root.querySelectorAll("[data-editor-panel]")];

    if (
      !visual ||
      !source ||
      !toolbar ||
      !status ||
      !counter ||
      !lineNumbers ||
      tabs.length !== 2 ||
      panels.length !== 2
    ) {
      throw new Error("Thiếu thành phần của rich editor.");
    }

    let currentView = "visual";
    let formattedSource = null;
    let savedVisualRange = null;
    let savedVisualOffsets = null;
    let savedSourceSelection = {
      start: 0,
      end: 0,
      direction: "none"
    };

    const sanitize = value => renderer.sanitizeHtml(value || "");

    // ---- Dán ảnh (ảnh chụp màn hình, ảnh sao chép) ----
    let pendingImageUploads = 0;

    function clipboardImages(clipboard) {
      if (!onImagePaste) return [];
      return [...(clipboard?.files || [])].filter(file => file.type.startsWith("image/"));
    }

    // Đoạn văn bản có kèm ảnh (Word, trang web) vẫn dán như HTML; chỉ ảnh đơn thuần mới tải lên.
    function htmlHasText(html) {
      if (!html) return false;
      const doc = new DOMParser().parseFromString(html, "text/html");
      return Boolean(doc.body.textContent.trim());
    }

    function updateUploadStatus() {
      root.classList.toggle("is-uploading-image", pendingImageUploads > 0);
      if (pendingImageUploads > 0) {
        status.textContent = `Đang tải ${pendingImageUploads} ảnh…`;
      } else {
        status.textContent = currentView === "visual" ? "Soạn thảo trực quan" : "HTML an toàn";
      }
    }

    async function uploadPastedImage(file) {
      pendingImageUploads += 1;
      updateUploadStatus();
      try {
        return await onImagePaste(file);
      } catch (error) {
        onToast(error?.message || "Không dán được ảnh.");
        return "";
      } finally {
        pendingImageUploads -= 1;
        updateUploadStatus();
      }
    }

    function pasteVisualImages(files) {
      const range = currentVisualRange();
      if (!range) return;
      range.deleteContents();

      for (const file of files) {
        const holder = document.createElement("span");
        holder.className = "editor-image-uploading";
        holder.contentEditable = "false";
        holder.textContent = "Đang tải ảnh…";
        range.insertNode(holder);
        range.setStartAfter(holder);
        range.collapse(true);
        placeCaretAfter(holder);

        uploadPastedImage(file).then(url => {
          // Hộp đã đóng hoặc nội dung đã được thay trong lúc tải: bỏ qua.
          if (!holder.isConnected) return;
          if (url) {
            const image = document.createElement("img");
            image.src = url;
            image.alt = "";
            holder.replaceWith(image);
          } else {
            holder.remove();
          }
          if (currentView === "visual") syncVisualToSource();
        });
      }
    }

    function pasteSourceImages(files) {
      const start = source.selectionStart;
      const end = source.selectionEnd;
      source.setRangeText("", start, end, "end");

      Promise.all(files.map(uploadPastedImage)).then(urls => {
        const tags = urls.filter(Boolean).map(url => `<img src="${url.replace(/"/g, "&quot;")}" alt="">`).join("\n");
        if (!tags) return;
        const at = Math.min(start, source.value.length);
        source.setRangeText(tags, at, at, "end");
        source.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    function pendingUploads() {
      return pendingImageUploads;
    }

    function updateLineNumbers() {
      const count = Math.max(1, source.value.split("\n").length);

      lineNumbers.textContent = Array.from(
        { length: count },
        (_, index) => String(index + 1)
      ).join("\n");
    }

    function syncLineNumberScroll() {
      lineNumbers.style.transform =
        `translateY(${-source.scrollTop}px)`;
    }


    const EDITOR_TEXT_BLOCK_SELECTOR =
      "p, h2, h3, h4, h5, li, blockquote, figcaption, td, th";

    const EDITOR_PROTECTED_FORMATTING_SELECTOR = [
      "pre",
      "code",
      "table",
      "details",
      ".tabs",
      ".enhanceable_content",
      ".accordion",
      "[role='tablist']",
      "[data-accordion]",
      "[data-notice-accordion]",
      ".weekly-tabs-root",
      ".weekly-accordion-root"
    ].join(", ");

    const EDITOR_INLINE_TAGS = new Set([
      "SPAN",
      "B",
      "STRONG",
      "EM",
      "I",
      "U",
      "S",
      "MARK",
      "A",
      "SMALL",
      "SUP",
      "SUB"
    ]);

    const PROMOTABLE_INLINE_STYLE_PROPERTIES = [
      "color",
      "font-size",
      "font-family",
      "font-style",
      "font-weight",
      "line-height",
      "letter-spacing",
      "white-space"
    ];

    function isProtectedFormattingContext(
      element
    ) {
      return Boolean(
        element?.closest?.(
          EDITOR_PROTECTED_FORMATTING_SELECTOR
        )
      );
    }

    function isSafeStyleCarrier(
      element
    ) {
      if (
        !(element instanceof Element) ||
        !EDITOR_INLINE_TAGS.has(
          element.tagName
        )
      ) {
        return false;
      }

      return [...element.attributes].every(
        attribute =>
          attribute.name === "style"
      );
    }

    function styleDepth(
      element
    ) {
      let depth = 0;
      let current = element;

      while (
        current &&
        current !== visual
      ) {
        depth += 1;
        current = current.parentElement;
      }

      return depth;
    }

    function topLevelNeedsParagraph(
      node
    ) {
      if (
        node.nodeType === Node.TEXT_NODE
      ) {
        return Boolean(
          node.nodeValue?.trim()
        );
      }

      if (
        node.nodeType !== Node.ELEMENT_NODE
      ) {
        return false;
      }

      if (
        isProtectedFormattingContext(node)
      ) {
        return false;
      }

      return (
        EDITOR_INLINE_TAGS.has(
          node.tagName
        ) ||
        node.tagName === "BR"
      );
    }

    function ensureTopLevelParagraphs() {
      const nodes = [
        ...visual.childNodes
      ];

      let paragraph = null;

      for (const node of nodes) {
        if (
          !topLevelNeedsParagraph(node)
        ) {
          paragraph = null;
          continue;
        }

        if (!paragraph) {
          paragraph =
            document.createElement("p");

          visual.insertBefore(
            paragraph,
            node
          );
        }

        paragraph.append(node);
      }
    }

    function textNodesOwnedByBlock(
      block
    ) {
      const walker =
        document.createTreeWalker(
          block,
          NodeFilter.SHOW_TEXT
        );

      const nodes = [];
      let node =
        walker.nextNode();

      while (node) {
        if (
          node.nodeValue?.trim()
        ) {
          const owner =
            node.parentElement?.closest(
              EDITOR_TEXT_BLOCK_SELECTOR
            );

          if (owner === block) {
            nodes.push(node);
          }
        }

        node =
          walker.nextNode();
      }

      return nodes;
    }

    function nearestDeclaredStyle(
      textNode,
      stopElement,
      property
    ) {
      let element =
        textNode.parentElement;

      while (
        element &&
        visual.contains(element)
      ) {
        const value =
          element.style
            ?.getPropertyValue(
              property
            )
            ?.trim();

        if (value) {
          return {
            element,
            value
          };
        }

        if (
          element === stopElement
        ) {
          break;
        }

        element =
          element.parentElement;
      }

      return null;
    }

    function normalizeBlockAlignment() {
      for (
        const block
        of visual.querySelectorAll(
          EDITOR_TEXT_BLOCK_SELECTOR
        )
      ) {
        if (
          isProtectedFormattingContext(
            block
          )
        ) {
          continue;
        }

        const textNodes =
          textNodesOwnedByBlock(
            block
          );

        if (!textNodes.length) {
          continue;
        }

        const resolved =
          textNodes.map(
            node =>
              nearestDeclaredStyle(
                node,
                block,
                "text-align"
              )
          );

        if (
          resolved.some(
            item => !item?.value
          )
        ) {
          continue;
        }

        const values =
          new Set(
            resolved.map(
              item =>
                item.value.toLowerCase()
            )
          );

        if (
          values.size !== 1
        ) {
          continue;
        }

        const [alignment] =
          values;

        if (
          ![
            "left",
            "center",
            "right",
            "justify",
            "start",
            "end"
          ].includes(alignment)
        ) {
          continue;
        }

        block.style.setProperty(
          "text-align",
          alignment
        );

        const touched =
          new Set();

        for (
          const item of resolved
        ) {
          let element =
            item.element;

          while (
            element &&
            element !== block
          ) {
            if (
              element.style
                ?.getPropertyValue(
                  "text-align"
                )
            ) {
              touched.add(element);
            }

            element =
              element.parentElement;
          }
        }

        for (
          const element
          of touched
        ) {
          element.style.removeProperty(
            "text-align"
          );

          if (
            !element.style.length
          ) {
            element.removeAttribute(
              "style"
            );
          }
        }
      }
    }

    function explicitStyleWithin(
      textNode,
      candidate,
      property
    ) {
      let element =
        textNode.parentElement;

      while (
        element &&
        candidate.contains(element)
      ) {
        const value =
          element.style
            ?.getPropertyValue(
              property
            )
            ?.trim();

        if (value) {
          return value;
        }

        if (
          element === candidate
        ) {
          break;
        }

        element =
          element.parentElement;
      }

      return "";
    }

    function normalizeComparableStyleValue(
      property,
      value
    ) {
      const probe =
        document.createElement("span");

      probe.style.setProperty(
        property,
        value
      );

      return (
        probe.style
          .getPropertyValue(property)
          .trim() ||
        String(value)
          .trim()
          .toLowerCase()
      );
    }

    function promoteUniformInlineStyles() {
      const candidates = [
        ...visual.querySelectorAll(
          "span, b, strong, em, i, u, s, mark"
        )
      ]
        .filter(
          element =>
            isSafeStyleCarrier(
              element
            ) &&
            !isProtectedFormattingContext(
              element
            )
        )
        .sort(
          (a, b) =>
            styleDepth(b) -
            styleDepth(a)
        );

      for (
        const candidate
        of candidates
      ) {
        if (
          !candidate.isConnected
        ) {
          continue;
        }

        const walker =
          document.createTreeWalker(
            candidate,
            NodeFilter.SHOW_TEXT
          );

        const textNodes = [];
        let textNode =
          walker.nextNode();

        while (textNode) {
          if (
            textNode.nodeValue?.trim()
          ) {
            textNodes.push(
              textNode
            );
          }

          textNode =
            walker.nextNode();
        }

        if (!textNodes.length) {
          continue;
        }

        for (
          const property
          of PROMOTABLE_INLINE_STYLE_PROPERTIES
        ) {
          const values =
            textNodes.map(
              node =>
                explicitStyleWithin(
                  node,
                  candidate,
                  property
                )
            );

          if (
            values.some(
              value => !value
            )
          ) {
            continue;
          }

          const normalized =
            values.map(
              value =>
                normalizeComparableStyleValue(
                  property,
                  value
                )
            );

          if (
            new Set(
              normalized
            ).size !== 1
          ) {
            continue;
          }

          const commonValue =
            values[0];

          candidate.style.setProperty(
            property,
            commonValue
          );

          for (
            const descendant
            of candidate.querySelectorAll(
              "[style]"
            )
          ) {
            const own =
              descendant.style
                .getPropertyValue(
                  property
                )
                .trim();

            if (
              own &&
              normalizeComparableStyleValue(
                property,
                own
              ) ===
                normalized[0]
            ) {
              descendant.style
                .removeProperty(
                  property
                );

              if (
                !descendant.style.length
              ) {
                descendant
                  .removeAttribute(
                    "style"
                  );
              }
            }
          }
        }
      }
    }

    function removeDuplicateInlineDeclarations() {
      const styled = [
        ...visual.querySelectorAll(
          "[style]"
        )
      ].filter(
        element =>
          EDITOR_INLINE_TAGS.has(
            element.tagName
          ) &&
          !isProtectedFormattingContext(
            element
          )
      );

      for (
        const element
        of styled
      ) {
        for (
          const property
          of [...element.style]
        ) {
          if (
            property ===
            "text-align"
          ) {
            continue;
          }

          const own =
            element.style
              .getPropertyValue(
                property
              )
              .trim();

          let ancestor =
            element.parentElement;
          let inheritedValue = "";

          while (
            ancestor &&
            ancestor !== visual
          ) {
            const value =
              ancestor.style
                ?.getPropertyValue(
                  property
                )
                ?.trim();

            if (value) {
              inheritedValue =
                value;
              break;
            }

            ancestor =
              ancestor.parentElement;
          }

          if (
            inheritedValue &&
            normalizeComparableStyleValue(
              property,
              own
            ) ===
              normalizeComparableStyleValue(
                property,
                inheritedValue
              )
          ) {
            element.style
              .removeProperty(
                property
              );
          }
        }

        if (
          element.tagName === "SPAN" &&
          element.style.display === "inline"
        ) {
          element.style.removeProperty(
            "display"
          );
        }

        if (
          !element.style.length
        ) {
          element.removeAttribute(
            "style"
          );
        }
      }
    }

    function removeNeutralInlineNoise() {
      for (
        const element
        of visual.querySelectorAll(
          "span[style], b[style], strong[style], em[style], i[style], u[style], s[style], mark[style]"
        )
      ) {
        if (
          isProtectedFormattingContext(
            element
          )
        ) {
          continue;
        }

        const parent =
          element.parentElement;

        if (!parent) {
          continue;
        }

        const neutralChecks = [
          ["font-style", "normal"],
          ["letter-spacing", "normal"],
          ["white-space", "normal"]
        ];

        for (
          const [property, neutral]
          of neutralChecks
        ) {
          const own =
            element.style
              .getPropertyValue(
                property
              )
              .trim()
              .toLowerCase();

          if (
            own !== neutral
          ) {
            continue;
          }

          const parentComputed =
            getComputedStyle(parent)
              .getPropertyValue(
                property
              )
              .trim()
              .toLowerCase();

          const elementComputed =
            getComputedStyle(element)
              .getPropertyValue(
                property
              )
              .trim()
              .toLowerCase();

          if (
            parentComputed ===
            elementComputed
          ) {
            element.style
              .removeProperty(
                property
              );
          }
        }

        if (
          !element.style
            .getPropertyValue(
              "text-decoration-line"
            )
        ) {
          for (
            const property
            of [
              "text-decoration-color",
              "text-decoration-style"
            ]
          ) {
            const value =
              element.style
                .getPropertyValue(
                  property
                )
                .trim()
                .toLowerCase();

            if (
              value === "initial" ||
              value === "currentcolor" ||
              value === "solid"
            ) {
              element.style
                .removeProperty(
                  property
                );
            }
          }
        }

        if (
          !element.style.length
        ) {
          element.removeAttribute(
            "style"
          );
        }
      }
    }

    function unwrapEmptyPlainSpans() {
      let changed = true;

      while (changed) {
        changed = false;

        for (
          const span
          of [
            ...visual.querySelectorAll(
              "span"
            )
          ].reverse()
        ) {
          if (
            span.attributes.length ||
            isProtectedFormattingContext(
              span
            )
          ) {
            continue;
          }

          unwrapElement(span);
          changed = true;
        }
      }
    }

    function normalizeVisualFormatting({
      restoreSelection = true
    } = {}) {
      const offsets =
        savedVisualOffsets
          ? {
              ...savedVisualOffsets
            }
          : null;

      ensureTopLevelParagraphs();
      normalizeBlockAlignment();
      promoteUniformInlineStyles();
      removeDuplicateInlineDeclarations();
      removeNeutralInlineNoise();
      unwrapEmptyPlainSpans();

      if (
        restoreSelection &&
        offsets
      ) {
        savedVisualOffsets =
          offsets;

        restoreVisualSelection({
          focus: false
        });
      }
    }

    function visualHtmlWithoutNormalization() {
      return sanitize(
        visual.innerHTML
      );
    }

    function updateCounterFromHtml(
      html = ""
    ) {
      const text = renderer.toPlainText(
        html,
        "html"
      );

      const chars = [...text].length;
      const words = text
        ? text.trim().split(/\s+/).filter(Boolean).length
        : 0;

      counter.textContent =
        `${chars} ký tự · ${words} từ`;
    }

    // Range.insertNode and textarea.setRangeText bypass native undo.
    // Keep one timeline per editor. Switching views only changes its presentation.
    const history = [];
    let position = -1;
    let typing = null;
    let applyingInlineCommand = false;

    function selectionOffsets() {
      return currentView === "visual" ? savedVisualOffsets
        : { start: source.selectionStart, end: source.selectionEnd };
    }

    function snapshot() {
      const code = currentView === "html";
      return {
        html: code ? sourceHtml() : source.value,
        formatted: code && source.value === formattedSource,
        raw: code ? source.value : null,
        selection: selectionOffsets()
      };
    }

    function resetHistory() {
      history.length = 0;
      position = 0;
      history.push(snapshot());
      typing = null;
    }

    function recordChange(type) {
      if (pendingImageUploads || visual.querySelector(".editor-image-uploading")) return;
      const next = snapshot();
      const prev = history[position];
      if (prev.html === next.html && prev.raw === next.raw) return;

      const now = performance.now();
      const group = ["insertText", "insertCompositionText", "deleteContentBackward",
        "deleteContentForward"].includes(type);
      if (!group || typing?.type !== type || now - typing.time > 1000) {
        history.splice(position + 1);
        if (history.length >= 101) history.shift();
        position = history.length;
      }
      history[position] = next;
      typing = group ? { type, time: now } : null;
    }

    function moveHistory(event, direction) {
      event.preventDefault();
      typing = null;
      if (pendingImageUploads) {
        onToast("Chờ ảnh tải xong rồi hãy hoàn tác hoặc làm lại.");
        return;
      }
      const entry = history[position + direction];
      if (!entry) return;
      position += direction;
      visual.innerHTML = entry.html;
      savedVisualRange = null;
      savedVisualOffsets = entry.raw === null ? entry.selection : null;
      formattedSource = null;
      source.value = entry.html;
      if (currentView === "html") {
        if (entry.raw === null) showFormattedSource();
        else {
          source.value = entry.raw;
          if (entry.formatted) formattedSource = entry.raw;
        }
        const range = entry.raw !== null && entry.selection;
        source.setSelectionRange(range ? range.start : 0, range ? range.end : 0);
        saveSourceSelection();
      } else {
        restoreVisualSelection({ focus: false });
      }
      updateLineNumbers();
      syncLineNumberScroll();
      updateCounter();
      history[position] = snapshot();
    }

    for (const field of [visual, source]) {
      field.addEventListener("keydown", event => {
        if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          moveHistory(event, key === "y" || event.shiftKey ? 1 : -1);
        }
      });
      field.addEventListener("beforeinput", event => {
        if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
          moveHistory(event, event.inputType === "historyUndo" ? -1 : 1);
          return;
        }
        if (field === visual) saveVisualSelection();
        const offsets = selectionOffsets();
        const previous = history[position].selection;
        if (offsets && (offsets.start !== offsets.end || offsets.start !== previous?.end)) {
          typing = null;
        }
        if (!pendingImageUploads && offsets) {
          history[position].selection = offsets;
        }
      });
      for (const name of ["pointerdown", "blur"]) {
        field.addEventListener(name, () => { typing = null; });
      }
    }

    function syncVisualTypingToSource() {
      /*
       * Khi gõ chữ bình thường chỉ mirror dữ liệu.
       * Không normalize/rebuild DOM trong mỗi input vì sẽ làm
       * caret nhảy về offset cũ.
       */
      const clean =
        visualHtmlWithoutNormalization();

      source.value = clean;
      updateLineNumbers();
      updateCounterFromHtml(clean);
    }

    function syncVisualToSource({ record = true } = {}) {
      /*
       * Full normalizer chỉ chạy ở ranh giới an toàn:
       * paste/format/save/chuyển tab.
       */
      saveVisualSelection();
      normalizeVisualFormatting();

      source.value = sanitize(
        visual.innerHTML
      );

      updateLineNumbers();
      updateCounterFromHtml(
        source.value
      );
      if (record) recordChange();
    }

    // Khi chỉ xem mã, giữ nguyên nội dung gốc và số ký tự khi quay lại hoặc lưu.
    function sourceHtml() {
      return source.value === formattedSource
        ? visualHtmlWithoutNormalization()
        : sanitize(source.value);
    }

    function showFormattedSource() {
      formattedSource = formatHtmlSource(source.value);
      source.value = formattedSource;
      updateLineNumbers();
      syncLineNumberScroll();
    }

    function syncSourceToVisual() {
      const clean = sourceHtml();
      formattedSource = null;

      source.value = clean;
      visual.innerHTML = clean;
      savedVisualRange = null;
      savedVisualOffsets = null;
      savedSourceSelection = {
        start: 0,
        end: 0,
        direction: "none"
      };

      normalizeVisualFormatting({
        restoreSelection: false
      });

      source.value = sanitize(
        visual.innerHTML
      );

      updateLineNumbers();
      updateCounter();
    }

    function updateCounter() {
      const html =
        currentView === "visual"
          ? visualHtmlWithoutNormalization()
          : sourceHtml();

      updateCounterFromHtml(html);
    }

    function setView(view, { focus = true } = {}) {
      if (!["visual", "html"].includes(view)) return;
      if (view !== currentView && pendingImageUploads > 0) {
        onToast("Chờ ảnh tải xong rồi hãy đổi chế độ soạn thảo.");
        return;
      }

      if (currentView === "visual" && view === "html") {
        syncVisualToSource({ record: false });
        showFormattedSource();
      } else if (currentView === "html" && view === "visual") {
        syncSourceToVisual();
      }

      if (view !== currentView) {
        currentView = view;
        typing = null;
        if (position >= 0) history[position] = snapshot();
      }
      root.dataset.view = view;

      for (const tab of tabs) {
        const active = tab.dataset.editorView === view;

        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }

      for (const panel of panels) {
        panel.hidden = panel.dataset.editorPanel !== view;
      }

      status.textContent =
        view === "visual"
          ? "Soạn thảo trực quan"
          : "HTML an toàn";

      updateCounter();

      if (!focus) return;

      requestAnimationFrame(() => {
        if (view === "visual") {
          visual.focus();
        } else {
          source.focus();
          syncLineNumberScroll();
        }
      });
    }

    function rangeBelongsToVisual(range) {
      if (!range) return false;

      const node = range.commonAncestorContainer;
      const element =
        node.nodeType === Node.ELEMENT_NODE
          ? node
          : node.parentElement;

      return Boolean(
        element &&
        (element === visual || visual.contains(element))
      );
    }

    function visualHasFocus() {
      const active = document.activeElement;
      return Boolean(
        active &&
        (active === visual || visual.contains(active))
      );
    }

    function visualOffsetsFromRange(range) {
      if (!range || !rangeBelongsToVisual(range)) return null;

      try {
        const startProbe = document.createRange();
        startProbe.selectNodeContents(visual);
        startProbe.setEnd(range.startContainer, range.startOffset);

        const endProbe = document.createRange();
        endProbe.selectNodeContents(visual);
        endProbe.setEnd(range.endContainer, range.endOffset);

        return {
          start: startProbe.toString().length,
          end: endProbe.toString().length
        };
      } catch {
        return null;
      }
    }

    function visualRangeFromOffsets(offsets) {
      if (!offsets) return null;

      const startTarget = Math.max(0, Number(offsets.start) || 0);
      const endTarget = Math.max(startTarget, Number(offsets.end) || 0);
      const walker = document.createTreeWalker(
        visual,
        NodeFilter.SHOW_TEXT
      );

      let position = 0;
      let startNode = null;
      let startOffset = 0;
      let endNode = null;
      let endOffset = 0;
      let lastNode = null;
      let node = walker.nextNode();

      while (node) {
        const length = node.nodeValue?.length || 0;
        const nextPosition = position + length;
        lastNode = node;

        if (!startNode && startTarget <= nextPosition) {
          startNode = node;
          startOffset = Math.min(
            length,
            Math.max(0, startTarget - position)
          );
        }

        if (!endNode && endTarget <= nextPosition) {
          endNode = node;
          endOffset = Math.min(
            length,
            Math.max(0, endTarget - position)
          );
          break;
        }

        position = nextPosition;
        node = walker.nextNode();
      }

      if (!startNode && lastNode) {
        startNode = lastNode;
        startOffset = lastNode.nodeValue?.length || 0;
      }

      if (!endNode && lastNode) {
        endNode = lastNode;
        endOffset = lastNode.nodeValue?.length || 0;
      }

      if (!startNode || !endNode) return null;

      try {
        const range = document.createRange();
        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);
        return range;
      } catch {
        return null;
      }
    }

    function rememberVisualRange(range) {
      if (!range || !rangeBelongsToVisual(range)) return false;

      savedVisualRange = range.cloneRange();
      const offsets = visualOffsetsFromRange(range);
      if (offsets) savedVisualOffsets = offsets;
      return true;
    }

    function saveVisualSelection() {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return false;

      const range = selection.getRangeAt(0);

      if (!rangeBelongsToVisual(range)) {
        return false;
      }

      /*
       * Toolbar controls can move focus away from contenteditable and
       * leave a collapsed caret behind. Do not let that transient caret
       * overwrite a meaningful highlighted range that we already saved.
       */
      if (
        range.collapsed &&
        savedVisualRange &&
        !savedVisualRange.collapsed &&
        !visualHasFocus()
      ) {
        return false;
      }

      rememberVisualRange(range);
      return true;
    }

    function saveSourceSelection() {
      const nextSelection = {
        start: source.selectionStart ?? 0,
        end: source.selectionEnd ?? 0,
        direction:
          source.selectionDirection || "none"
      };

      /* Preserve a non-empty HTML selection while a toolbar control owns focus. */
      if (
        nextSelection.start === nextSelection.end &&
        savedSourceSelection.start !== savedSourceSelection.end &&
        document.activeElement !== source
      ) {
        return savedSourceSelection;
      }

      savedSourceSelection = nextSelection;
      return savedSourceSelection;
    }

    function captureSelection() {
      if (currentView === "visual") {
        saveVisualSelection();
        return;
      }

      saveSourceSelection();
    }

    function restoreVisualSelection({
      focus = true
    } = {}) {
      /*
       * Logical character offsets are authoritative. DOM Range objects can
       * remain syntactically valid after contenteditable normalizes/rebuilds
       * its children while pointing at detached or collapsed nodes.
       */
      let range = visualRangeFromOffsets(savedVisualOffsets);

      if (!range) {
        range = savedVisualRange;
        if (!range || !rangeBelongsToVisual(range)) return null;
      }

      try {
        const selection = window.getSelection();
        if (!selection) return null;

        if (focus) {
          try {
            visual.focus({ preventScroll: true });
          } catch {
            visual.focus();
          }
        }

        selection.removeAllRanges();
        selection.addRange(range);
        rememberVisualRange(range);
        return range;
      } catch {
        savedVisualRange = null;
        return null;
      }
    }

    function restoreSourceSelection({
      focus = true
    } = {}) {
      const start = Math.min(
        savedSourceSelection.start,
        source.value.length
      );
      const end = Math.min(
        savedSourceSelection.end,
        source.value.length
      );

      if (focus) {
        try {
          source.focus({ preventScroll: true });
        } catch {
          source.focus();
        }
      }

      source.setSelectionRange(
        start,
        end,
        savedSourceSelection.direction
      );

      return {
        start,
        end,
        direction: savedSourceSelection.direction
      };
    }

    function restoreSelection(options = {}) {
      return currentView === "visual"
        ? restoreVisualSelection(options)
        : restoreSourceSelection(options);
    }

    function currentVisualRange() {
      const selection = window.getSelection();

      if (selection?.rangeCount) {
        const range = selection.getRangeAt(0);

        if (rangeBelongsToVisual(range)) {
          rememberVisualRange(range);
          return range;
        }
      }

      return restoreVisualSelection({
        focus: false
      });
    }

    function currentSourceSelection() {
      if (document.activeElement === source) {
        saveSourceSelection();
      }

      return restoreSourceSelection({
        focus: false
      });
    }

    function selectContents(node) {
      const selection = window.getSelection();
      if (!selection) return;

      const range = document.createRange();

      range.selectNodeContents(node);
      selection.removeAllRanges();
      selection.addRange(range);

      rememberVisualRange(range);
    }

    function placeCaretAfter(node) {
      const selection = window.getSelection();
      if (!selection) return;

      const range = document.createRange();

      range.setStartAfter(node);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);

      rememberVisualRange(range);
    }

    function visualTextSegments(range) {
    if (!range || range.collapsed) return [];

    const walker = document.createTreeWalker(
      visual,
      NodeFilter.SHOW_TEXT
    );
    const segments = [];
    let node = walker.nextNode();

    while (node) {
      const parent = node.parentElement;

      if (
        node.nodeValue?.length &&
        parent &&
        !parent.closest("style, script")
      ) {
        try {
          if (range.intersectsNode(node)) {
            let start = 0;
            let end = node.nodeValue.length;

            if (node === range.startContainer) {
              start = range.startOffset;
            }

            if (node === range.endContainer) {
              end = range.endOffset;
            }

            if (start < end) {
              segments.push({ node, start, end });
            }
          }
        } catch {
          // Ignore detached nodes while the DOM is changing.
        }
      }

      node = walker.nextNode();
    }

    return segments;
  }

  function wrapVisualSegments(range, createWrapper) {
    const segments = visualTextSegments(range);
    const wrappers = [];

    for (const segment of [...segments].reverse()) {
      const { node, start, end } = segment;
      let selectedNode = node;

      if (end < selectedNode.nodeValue.length) {
        selectedNode.splitText(end);
      }

      if (start > 0) {
        selectedNode = selectedNode.splitText(start);
      }

      const wrapper = createWrapper();
      selectedNode.parentNode.insertBefore(wrapper, selectedNode);
      wrapper.append(selectedNode);
      wrappers.push(wrapper);
    }

    wrappers.reverse();
    return wrappers;
  }

  function selectWrapperRange(wrappers) {
    if (!wrappers.length) return;

    const selection = window.getSelection();
    if (!selection) return;

    const range = document.createRange();
    range.setStartBefore(wrappers[0]);
    range.setEndAfter(wrappers[wrappers.length - 1]);

    selection.removeAllRanges();
    selection.addRange(range);
    rememberVisualRange(range);
  }

  function wrapVisual(tag, placeholder) {
    const range = currentVisualRange();

    if (!range) {
      visual.focus();
      return;
    }

    if (range.collapsed) {
      const wrapper = document.createElement(tag);
      wrapper.textContent = placeholder;
      range.insertNode(wrapper);
      selectContents(wrapper);
      syncVisualToSource();
      return;
    }

    const wrappers = wrapVisualSegments(
      range,
      () => document.createElement(tag)
    );

    if (!wrappers.length) return;

    selectWrapperRange(wrappers);
    syncVisualToSource();
  }

  function cssTextFromObject(styles = {}) {
      return Object.entries(styles)
        .filter(([, value]) => String(value || "").trim())
        .map(([property, value]) =>
          `${property}: ${String(value).trim()}`
        )
        .join("; ");
    }

    function isPlainStyleSpan(element) {
      return Boolean(
        element?.matches?.("span[style]") &&
        [...element.attributes].every(
          attribute => attribute.name === "style"
        )
      );
    }

    function styleValueMeansRemove(
      property,
      value
    ) {
      return (
        !value ||
        (
          property === "color" &&
          value === "inherit"
        ) ||
        (
          (
            property === "background" ||
            property === "background-color"
          ) &&
          value === "transparent"
        )
      );
    }

    function applyStyleProperties(
      element,
      styles = {}
    ) {
      if (!(element instanceof Element)) {
        return;
      }

      for (
        const [property, rawValue]
        of Object.entries(styles)
      ) {
        const value =
          String(rawValue ?? "").trim();

        if (
          styleValueMeansRemove(
            property,
            value
          )
        ) {
          element.style.removeProperty(
            property
          );
          continue;
        }

        element.style.setProperty(
          property,
          value
        );
      }

      if (!element.style.length) {
        element.removeAttribute("style");
      }
    }

    function isolateVisualTextSegment(
      segment
    ) {
      let {
        node,
        start,
        end
      } = segment;

      if (!node?.isConnected) {
        return null;
      }

      let selectedNode = node;

      if (
        end <
        selectedNode.nodeValue.length
      ) {
        selectedNode.splitText(end);
      }

      if (start > 0) {
        selectedNode =
          selectedNode.splitText(start);
      }

      return selectedNode;
    }

    function reusableStyleSpanForNode(
      selectedNode
    ) {
      const parent =
        selectedNode?.parentElement;

      if (
        !parent?.matches?.("span[style]") ||
        parent.childNodes.length !== 1 ||
        parent.firstChild !== selectedNode
      ) {
        return null;
      }

      return parent;
    }

    function flattenEquivalentStyleParents(
      span
    ) {
      let current = span;

      /*
       * Chỉ gộp các span style thuần do editor tạo và có cùng phạm vi.
       * Span có class/data/ARIA của nội dung người dùng được giữ nguyên.
       */
      while (
        isPlainStyleSpan(current) &&
        isPlainStyleSpan(
          current.parentElement
        ) &&
        current.parentElement
          .childNodes.length === 1 &&
        current.parentElement
          .firstChild === current
      ) {
        const outer =
          current.parentElement;

        for (
          const property
          of [...current.style]
        ) {
          outer.style.setProperty(
            property,
            current.style
              .getPropertyValue(property),
            current.style
              .getPropertyPriority(property)
          );
        }

        while (current.firstChild) {
          outer.insertBefore(
            current.firstChild,
            current
          );
        }

        current.remove();
        current = outer;
      }

      return current;
    }

    function removeEmptyStyleSpan(
      span
    ) {
      if (
        !span ||
        span.hasAttribute("style")
      ) {
        return;
      }

      unwrapElement(span);
    }

    function wrapVisualStyle(
      styles = {},
      placeholder = "nội dung"
    ) {
      const range =
        currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      /*
       * Logical offsets là nguồn sự thật cho selection.
       * Lưu trước khi split/merge DOM.
       */
      rememberVisualRange(range);

      if (range.collapsed) {
        const wrapper =
          document.createElement("span");

        applyStyleProperties(
          wrapper,
          styles
        );

        if (
          !wrapper.hasAttribute("style")
        ) {
          return;
        }

        wrapper.textContent =
          placeholder;

        range.insertNode(wrapper);
        selectContents(wrapper);
        syncVisualToSource();
        return;
      }

      const segments =
        visualTextSegments(range);

      if (!segments.length) {
        return;
      }

      for (
        const segment
        of [...segments].reverse()
      ) {
        const selectedNode =
          isolateVisualTextSegment(
            segment
          );

        if (!selectedNode) {
          continue;
        }

        let target =
          reusableStyleSpanForNode(
            selectedNode
          );

        if (target) {
          target =
            flattenEquivalentStyleParents(
              target
            );
        } else {
          target =
            document.createElement(
              "span"
            );

          selectedNode.parentNode
            .insertBefore(
              target,
              selectedNode
            );

          target.append(
            selectedNode
          );
        }

        applyStyleProperties(
          target,
          styles
        );

        if (
          target.hasAttribute("style")
        ) {
          flattenEquivalentStyleParents(
            target
          );
        } else {
          removeEmptyStyleSpan(
            target
          );
        }
      }

      syncVisualToSource();

      /*
       * Text không đổi. Khôi phục theo offsets thay vì chọn wrapper,
       * nhờ vậy thuộc tính kế tiếp tiếp tục áp dụng cùng selection.
       */
      restoreVisualSelection({
        focus: false
      });
    }

    function closestTextBlock(node) {
      const element =
        node?.nodeType === Node.ELEMENT_NODE
          ? node
          : node?.parentElement;

      if (!element) return null;

      const block = element.closest(
        EDITOR_TEXT_BLOCK_SELECTOR
      );

      if (
        block &&
        visual.contains(block)
      ) {
        return block;
      }

      /*
       * Với HTML prose dán từ Word/Google Docs có thể chỉ có div/span.
       * Cho phép container cấu trúc thuần làm block căn lề, nhưng tuyệt đối
       * không chạm vào tab/accordion/table/code/details.
       */
      const container =
        element.closest(
          "div, section, article"
        );

      if (
        container &&
        container !== visual &&
        visual.contains(container) &&
        !isProtectedFormattingContext(
          container
        )
      ) {
        return container;
      }

      return null;
    }

    function blocksForVisualRange(range) {
      if (!range) return [];

      if (range.collapsed) {
        const block = closestTextBlock(
          range.startContainer
        );

        return block ? [block] : [];
      }

      const blocks = new Set();
      const walker = document.createTreeWalker(
        visual,
        NodeFilter.SHOW_TEXT
      );

      let node = walker.nextNode();

      while (node) {
        try {
          if (
            node.nodeValue?.trim() &&
            range.intersectsNode(node)
          ) {
            const block = closestTextBlock(node);

            if (block) {
              blocks.add(block);
            }
          }
        } catch {
          // Ignore detached nodes.
        }

        node = walker.nextNode();
      }

      if (!blocks.size) {
        const startBlock = closestTextBlock(
          range.startContainer
        );
        const endBlock = closestTextBlock(
          range.endContainer
        );

        if (startBlock) blocks.add(startBlock);
        if (endBlock) blocks.add(endBlock);
      }

      return [...blocks];
    }

    function applyVisualBlockStyle(styles = {}) {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      const blocks = blocksForVisualRange(range);

      if (!blocks.length) {
        wrapVisualStyle(styles);
        return;
      }

      for (const block of blocks) {
        for (const [property, value] of Object.entries(styles)) {
          block.style.setProperty(
            property,
            String(value || "").trim()
          );
        }
      }

      savedVisualRange = range.cloneRange();
      syncVisualToSource();
    }

    function replaceSourceWithStyle(
      styles = {},
      {
        block = false,
        placeholder = "nội dung"
      } = {}
    ) {
      const cssText = cssTextFromObject(styles);
      if (!cssText) return;

      const {
        start,
        end
      } = currentSourceSelection();
      const selected =
        source.value.slice(start, end) || placeholder;

      const tag = block ? "div" : "span";
      const html =
        `<${tag} style="${cssText}">${selected}</${tag}>`;

      source.setRangeText(
        html,
        start,
        end,
        "select"
      );

      source.focus();
      source.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }

    function applyInlineStyle(styles = {}) {
      if (currentView === "visual") {
        wrapVisualStyle(styles);
      } else {
        replaceSourceWithStyle(styles);
      }
    }

    function applyBlockStyle(styles = {}) {
      if (currentView === "visual") {
        applyVisualBlockStyle(styles);
      } else {
        replaceSourceWithStyle(
          styles,
          {
            block: true,
            placeholder: "Nội dung căn chỉnh"
          }
        );
      }
    }

    function unwrapElement(element) {
      if (!element?.parentNode) return;

      while (element.firstChild) {
        element.parentNode.insertBefore(
          element.firstChild,
          element
        );
      }

      element.remove();
    }

    function clearVisualFormatting() {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      if (range.collapsed) {
        const element =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? range.startContainer
            : range.startContainer.parentElement;

        const inline = element?.closest(
          "strong, b, em, i, u, s, mark, span"
        );

        if (
          inline &&
          inline !== visual &&
          visual.contains(inline)
        ) {
          unwrapElement(inline);
          syncVisualToSource();
        }

        return;
      }

      const fragment = range.extractContents();

      for (const element of [
        ...fragment.querySelectorAll("*")
      ]) {
        for (const property of [
          "font-family",
          "font-size",
          "font-weight",
          "font-style",
          "color",
          "background",
          "background-color",
          "text-decoration",
          "text-decoration-line",
          "text-align"
        ]) {
          element.style.removeProperty(property);
        }

        if (!element.getAttribute("style")?.trim()) {
          element.removeAttribute("style");
        }
      }

      for (const element of [
        ...fragment.querySelectorAll(
          "strong, b, em, i, u, s, mark"
        )
      ].reverse()) {
        unwrapElement(element);
      }

      const wrapper = document.createElement("span");
      wrapper.append(fragment);
      range.insertNode(wrapper);

      selectContents(wrapper);
      syncVisualToSource();
    }

    function clearSourceFormatting() {
      const {
        start,
        end
      } = currentSourceSelection();

      if (start === end) {
        onToast(
          "Trong HTML, hãy chọn đoạn mã cần xóa định dạng."
        );
        return;
      }

      let selected = source.value.slice(start, end);

      selected = selected
        .replace(
          /<\/?(?:strong|b|em|i|u|s|mark)\b[^>]*>/gi,
          ""
        )
        .replace(
          /(<[^>]+)\sstyle=(["'])[\s\S]*?\2([^>]*>)/gi,
          "$1$3"
        );

      source.setRangeText(
        selected,
        start,
        end,
        "select"
      );

      source.focus();
      source.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }

    function clearFormatting() {
      if (currentView === "visual") {
        clearVisualFormatting();
      } else {
        clearSourceFormatting();
      }
    }

    function formatVisualBlock(tag, placeholder) {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      const startNode = range.startContainer;
      const endNode = range.endContainer;

      const startElement =
        startNode.nodeType === Node.ELEMENT_NODE
          ? startNode
          : startNode.parentElement;

      const endElement =
        endNode.nodeType === Node.ELEMENT_NODE
          ? endNode
          : endNode.parentElement;

      const selector = "p, h2, h3, h4, h5";

      const startBlock =
        startElement?.closest(selector);
      const endBlock =
        endElement?.closest(selector);

      if (
        startBlock &&
        startBlock === endBlock &&
        startBlock !== visual &&
        visual.contains(startBlock)
      ) {
        const replacement =
          document.createElement(tag);

        while (startBlock.firstChild) {
          replacement.append(
            startBlock.firstChild
          );
        }

        if (!replacement.textContent.trim()) {
          replacement.textContent = placeholder;
        }

        startBlock.replaceWith(replacement);
        selectContents(replacement);
        syncVisualToSource();
        return;
      }

      wrapVisual(tag, placeholder);
    }

    function makeVisualList(tag) {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      const selected = range.toString().trim();
      const items = selected
        ? selected
            .split(/\n+/)
            .map(value => value.trim())
            .filter(Boolean)
        : ["Mục thứ nhất", "Mục thứ hai"];

      const list = document.createElement(tag);

      for (const text of items) {
        const item = document.createElement("li");
        item.textContent = text;
        list.append(item);
      }

      range.deleteContents();
      range.insertNode(list);

      const first = list.querySelector("li");
      first
        ? selectContents(first)
        : placeCaretAfter(list);

      syncVisualToSource();
    }

    function promptSafeUrl() {
      const url = prompt(
        "Nhập địa chỉ liên kết (https://...):",
        "https://"
      );

      if (!url) return "";

      const safeUrl = renderer.safeLinkUrl(url);

      if (!safeUrl) {
        onToast("Liên kết không hợp lệ.");
        return "";
      }

      return safeUrl;
    }

    function makeVisualLink() {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      const safeUrl = promptSafeUrl();
      if (!safeUrl) return;

      const anchor = document.createElement("a");

      anchor.href = safeUrl;

      if (/^https?:\/\//i.test(safeUrl)) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }

      if (range.collapsed) {
        anchor.textContent = "tên liên kết";
        range.insertNode(anchor);
      } else {
        anchor.append(range.extractContents());
        range.insertNode(anchor);
      }

      selectContents(anchor);
      syncVisualToSource();
    }

    function replaceSourceSelection(
      before,
      after,
      placeholder
    ) {
      const {
        start,
        end
      } = currentSourceSelection();
      const selected =
        source.value.slice(start, end) || placeholder;

      source.setRangeText(
        `${before}${selected}${after}`,
        start,
        end,
        "select"
      );

      if (start === end) {
        source.setSelectionRange(
          start + before.length,
          start + before.length + selected.length
        );
      }

      source.focus();
      source.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }

    function makeSourceList(tag) {
      const {
        start,
        end
      } = currentSourceSelection();
      const selected =
        source.value.slice(start, end).trim();

      const items = selected
        ? selected
            .split("\n")
            .map(value => value.trim())
            .filter(Boolean)
        : ["Mục thứ nhất", "Mục thứ hai"];

      const block = [
        `<${tag}>`,
        ...items.map(item => `  <li>${item}</li>`),
        `</${tag}>`
      ].join("\n");

      source.setRangeText(
        block,
        start,
        end,
        "end"
      );

      source.focus();
      source.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }

    function makeSourceLink() {
      const {
        start,
        end
      } = currentSourceSelection();
      const selected =
        source.value.slice(start, end) ||
        "tên liên kết";

      const safeUrl = promptSafeUrl();
      if (!safeUrl) return;

      const escapedUrl = safeUrl
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;");

      source.setRangeText(
        `<a href="${escapedUrl}">${selected}</a>`,
        start,
        end,
        "end"
      );

      source.focus();
      source.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }

    function toggleVisualInlineCommand(
      command,
      fallbackTag,
      placeholder
    ) {
      const range = currentVisualRange();

      if (!range) {
        visual.focus();
        return;
      }

      if (range.collapsed) {
        wrapVisual(fallbackTag, placeholder);
        return;
      }

      try {
        visual.focus({ preventScroll: true });
      } catch {
        visual.focus();
      }

      const selection = window.getSelection();
      if (!selection) return;

      selection.removeAllRanges();
      selection.addRange(range);

      /*
       * Browser editing commands implement true inline toggles: they split
       * existing markup at selection boundaries and remove a mark when the
       * whole selection already has it. This avoids endlessly nesting
       * <strong>/<em>/<u>/<s> wrappers after sequential formatting.
       */
      let changed;
      applyingInlineCommand = true;
      try {
        changed = document.execCommand?.(command, false, null);
      } finally {
        applyingInlineCommand = false;
      }

      if (!changed) {
        wrapVisual(fallbackTag, placeholder);
        return;
      }

      saveVisualSelection();
      syncVisualToSource();
    }

    function applyFormat(format) {
      if (currentView === "visual") {
        if (format === "bold") {
          toggleVisualInlineCommand(
            "bold",
            "strong",
            "nội dung đậm"
          );
        } else if (format === "italic") {
          toggleVisualInlineCommand(
            "italic",
            "em",
            "nội dung nghiêng"
          );
        } else if (format === "underline") {
          toggleVisualInlineCommand(
            "underline",
            "u",
            "nội dung gạch chân"
          );
        } else if (format === "strike") {
          toggleVisualInlineCommand(
            "strikeThrough",
            "s",
            "nội dung gạch ngang"
          );
        } else if (format === "heading") {
          formatVisualBlock("h3", "Tiêu đề");
        } else if (format === "bullet") {
          makeVisualList("ul");
        } else if (format === "numbered") {
          makeVisualList("ol");
        } else if (format === "quote") {
          wrapVisual(
            "blockquote",
            "Nội dung trích dẫn"
          );
        } else if (format === "link") {
          makeVisualLink();
        }

        return;
      }

      if (format === "bold") {
        replaceSourceSelection(
          "<strong>",
          "</strong>",
          "nội dung đậm"
        );
      } else if (format === "italic") {
        replaceSourceSelection(
          "<em>",
          "</em>",
          "nội dung nghiêng"
        );
      } else if (format === "underline") {
        replaceSourceSelection(
          "<u>",
          "</u>",
          "nội dung gạch chân"
        );
      } else if (format === "strike") {
        replaceSourceSelection(
          "<s>",
          "</s>",
          "nội dung gạch ngang"
        );
      } else if (format === "heading") {
        replaceSourceSelection(
          "<h3>",
          "</h3>",
          "Tiêu đề"
        );
      } else if (format === "bullet") {
        makeSourceList("ul");
      } else if (format === "numbered") {
        makeSourceList("ol");
      } else if (format === "quote") {
        replaceSourceSelection(
          "<blockquote>",
          "</blockquote>",
          "Nội dung trích dẫn"
        );
      } else if (format === "link") {
        makeSourceLink();
      }
    }

    function pasteVisual(event) {
      event.preventDefault();

      const clipboard = event.clipboardData;
      const pastedHtml =
        clipboard?.getData("text/html") || "";
      const pastedText =
        clipboard?.getData("text/plain") || "";
      const images = clipboardImages(clipboard);

      if (images.length && !htmlHasText(pastedHtml)) {
        pasteVisualImages(images);
        return;
      }

      const range = currentVisualRange();

      if (!range) return;

      range.deleteContents();

      if (pastedHtml) {
        const fragment =
          range.createContextualFragment(
            sanitize(pastedHtml)
          );

        const lastNode = fragment.lastChild;

        range.insertNode(fragment);

        if (lastNode) {
          placeCaretAfter(lastNode);
        }
      } else {
        const textNode =
          document.createTextNode(pastedText);

        range.insertNode(textNode);
        placeCaretAfter(textNode);
      }

      syncVisualToSource();
    }

    function handleVisualKeydown(event) {
      if (!(event.ctrlKey || event.metaKey)) return;

      const key = event.key.toLowerCase();

      if (key === "b") {
        event.preventDefault();
        toggleVisualInlineCommand(
          "bold",
          "strong",
          "nội dung đậm"
        );
      } else if (key === "i") {
        event.preventDefault();
        toggleVisualInlineCommand(
          "italic",
          "em",
          "nội dung nghiêng"
        );
      } else if (key === "u") {
        event.preventDefault();
        toggleVisualInlineCommand(
          "underline",
          "u",
          "nội dung gạch chân"
        );
      }
    }

    function handleSourceKeydown(event) {
      if (
        event.key === "Tab" &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        event.preventDefault();

        source.setRangeText(
          "  ",
          source.selectionStart,
          source.selectionEnd,
          "end"
        );

        source.dispatchEvent(
          new Event("input", { bubbles: true })
        );

        return;
      }

      if (!(event.ctrlKey || event.metaKey)) return;

      const key = event.key.toLowerCase();

      if (key === "b") {
        event.preventDefault();

        replaceSourceSelection(
          "<strong>",
          "</strong>",
          "nội dung đậm"
        );
      } else if (key === "i") {
        event.preventDefault();

        replaceSourceSelection(
          "<em>",
          "</em>",
          "nội dung nghiêng"
        );
      } else if (key === "u") {
        event.preventDefault();

        replaceSourceSelection(
          "<u>",
          "</u>",
          "nội dung gạch chân"
        );
      }
    }

    function handleTabKeydown(event) {
      const index = tabs.indexOf(event.currentTarget);
      if (index < 0) return;

      let next = index;

      if (event.key === "ArrowRight") {
        next = (index + 1) % tabs.length;
      } else if (event.key === "ArrowLeft") {
        next =
          (index - 1 + tabs.length) %
          tabs.length;
      } else if (event.key === "Home") {
        next = 0;
      } else if (event.key === "End") {
        next = tabs.length - 1;
      } else {
        return;
      }

      event.preventDefault();

      setView(tabs[next].dataset.editorView);
      tabs[next].focus();
    }

    for (const tab of tabs) {
      tab.addEventListener(
        "click",
        () => setView(tab.dataset.editorView)
      );

      tab.addEventListener(
        "keydown",
        handleTabKeydown
      );
    }

    toolbar.addEventListener(
      "pointerdown",
      event => {
        captureSelection();

        if (event.target.closest("[data-format]")) {
          event.preventDefault();
        }
      }
    );

    toolbar.addEventListener(
      "click",
      event => {
        const button =
          event.target.closest("[data-format]");

        if (button) {
          applyFormat(button.dataset.format);
        }
      }
    );

    visual.addEventListener(
      "input",
      event => {
        /*
         * Browser vừa đặt caret đúng vị trí sau ký tự mới.
         * Lưu selection đó trước rồi chỉ mirror HTML.
         */
        saveVisualSelection();
        syncVisualTypingToSource();
        // Inline commands finish normalizing in syncVisualToSource.
        if (!applyingInlineCommand) recordChange(event.inputType);
      }
    );
    visual.addEventListener(
      "paste",
      pasteVisual
    );
    source.addEventListener("paste", event => {
      const images = clipboardImages(event.clipboardData);
      if (!images.length || event.clipboardData.getData("text/plain")) return;
      event.preventDefault();
      pasteSourceImages(images);
    });
    visual.addEventListener(
      "keydown",
      handleVisualKeydown
    );

    for (const eventName of [
      "keyup",
      "mouseup",
      "focus"
    ]) {
      visual.addEventListener(
        eventName,
        saveVisualSelection
      );
    }

    source.addEventListener(
      "input",
      event => {
        recordChange(event.inputType);
        updateLineNumbers();
        updateCounter();
      }
    );

    source.addEventListener(
      "scroll",
      syncLineNumberScroll,
      { passive: true }
    );

    for (const eventName of [
      "select",
      "keyup",
      "mouseup",
      "focus",
      "input"
    ]) {
      source.addEventListener(
        eventName,
        saveSourceSelection
      );
    }

    source.addEventListener(
      "keydown",
      handleSourceKeydown
    );

    function setHtml(
      value = "",
      { view = "visual", focus = false } = {}
    ) {
      const clean = sanitize(value);
      formattedSource = null;

      source.value = clean;
      visual.innerHTML = clean;
      savedVisualRange = null;
      savedVisualOffsets = null;
      savedSourceSelection = {
        start: 0,
        end: 0,
        direction: "none"
      };

      normalizeVisualFormatting({
        restoreSelection: false
      });

      source.value = sanitize(
        visual.innerHTML
      );

      updateLineNumbers();
      syncLineNumberScroll();
      updateCounter();
      if (currentView === "html" && view === "html") showFormattedSource();
      setView(view, { focus });
      resetHistory();
    }

    function getHtml() {
      if (currentView === "visual") {
        syncVisualToSource({ record: false });
      } else {
        syncSourceToVisual();
      }

      const clean = sanitize(source.value);

      source.value = clean;
      visual.innerHTML = clean;

      if (currentView === "html") showFormattedSource();
      updateLineNumbers();
      updateCounter();

      return clean;
    }

    function clear() {
      formattedSource = null;
      source.value = "";
      visual.innerHTML = "";
      savedVisualRange = null;
      savedVisualOffsets = null;
      savedSourceSelection = {
        start: 0,
        end: 0,
        direction: "none"
      };

      updateLineNumbers();
      syncLineNumberScroll();
      setView("visual", { focus: false });
      updateCounter();
      resetHistory();
    }

    clear();

    return Object.freeze({
      setHtml,
      getHtml,
      clear,
      setView,
      getView: () => currentView,
      applyInlineStyle,
      applyBlockStyle,
      clearFormatting,
      captureSelection,
      restoreSelection,
      pendingUploads,
      focus: () => {
        if (currentView === "html") {
          source.focus();
        } else {
          visual.focus();
        }
      }
    });
  }

  window.WeeklyRichEditor = Object.freeze({
    create
  });
})();
