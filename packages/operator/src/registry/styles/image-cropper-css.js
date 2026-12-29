let next_id = 0;

/**
 * Bind one open dialog. The caller owns the dialog and closes it on cancel
 * or after accepting the canvas. Return the cleanup to run at close.
 * @param {HTMLElement} root
 * @param {{src: string, aspect: number, round?: boolean, on_crop: (canvas: HTMLCanvasElement) => void}} options
 */
export function image_cropper(root, { src, aspect, round, on_crop }) {
  const host = root.querySelector(".ds-image-cropper");
  const apply = root.querySelector("[data-ds-apply]");
  if (!(host instanceof HTMLElement) || !(apply instanceof HTMLButtonElement))
    throw new Error(
      "Image cropper needs a .ds-image-cropper and a [data-ds-apply] button."
    );

  const controller = new AbortController();
  const { signal } = controller;
  apply.disabled = true;
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.textContent = "Loading image…";
  host.replaceChildren(status);

  const image = new Image();
  image.alt = "";
  image.draggable = false;
  image.crossOrigin = "anonymous";
  image.addEventListener(
    "error",
    () => {
      status.textContent =
        "Couldn’t load this image. Cancel and choose another image.";
    },
    { signal }
  );
  image.addEventListener("load", ready, { signal });
  image.src = src;

  function ready() {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const ratio = round ? 1 : aspect;
    const stage = document.createElement("div");
    stage.className = "ds-crop-stage";
    // Source coordinates always start on the left, including on an RTL page.
    stage.dir = "ltr";
    stage.style.setProperty("--ds-image-ratio", String(width / height));
    stage.toggleAttribute("data-round", !!round);
    const mask = document.createElement("div");
    mask.className = "ds-crop-mask";
    const hint = document.createElement("div");
    hint.id = `ds-crop-hint-${++next_id}`;
    hint.className = "ds-sr-only sr-only";
    hint.textContent =
      "Arrow keys move the crop area. Alt with an arrow key resizes it. On a corner, use the arrow keys to move that corner.";
    const frame = document.createElement("div");
    frame.className = "ds-crop-area";
    frame.setAttribute("role", "group");
    frame.setAttribute("aria-label", "Crop area");
    frame.setAttribute("aria-describedby", hint.id);
    frame.tabIndex = 0;
    for (const corner of [
      "top left",
      "top right",
      "bottom left",
      "bottom right",
    ]) {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.dataset.corner = corner;
      handle.setAttribute("aria-label", `Resize from ${corner}`);
      handle.setAttribute("aria-describedby", hint.id);
      frame.append(handle);
    }
    stage.append(image, mask, frame);
    host.prepend(stage, hint);

    // Keep the crop in original pixels. Resizing the dialog changes only
    // the projection of these coordinates onto the preview.
    const max = Math.min(width, height * ratio);
    const initial = max * 0.84;
    let box = {
      x: (width - initial) / 2,
      y: (height - initial / ratio) / 2,
      w: initial,
    };
    function draw(announce = true) {
      const { x, y, w } = box;
      const h = w / ratio;
      stage.style.setProperty("--ds-crop-x", `${(100 * x) / width}%`);
      stage.style.setProperty("--ds-crop-y", `${(100 * y) / height}%`);
      stage.style.setProperty("--ds-crop-w", `${(100 * w) / width}%`);
      stage.style.setProperty("--ds-crop-h", `${(100 * h) / height}%`);
      if (announce) {
        status.className = hint.className;
        status.textContent = `${Math.round(w)} by ${Math.round(h)} pixels, ${Math.round(x)} from the left, ${Math.round(y)} from the top.`;
      }
    }
    draw();
    apply.disabled = false;

    /** @param {typeof box} start @param {number} dx @param {number} dy @param {string} [corner] */
    function adjust(start, dx, dy, corner) {
      const { x, y, w } = start;
      if (!corner) {
        box = {
          x: Math.max(0, Math.min(width - w, x + dx)),
          y: Math.max(0, Math.min(height - w / ratio, y + dy)),
          w,
        };
        return;
      }
      // Hold the opposite corner still. Use the dominant axis so dragging
      // straight up or along the diagonal both track the pointer.
      const left = corner.endsWith("left");
      const top = corner.startsWith("top");
      const delta =
        Math.abs(dx) >= Math.abs(dy * ratio)
          ? left
            ? -dx
            : dx
          : (top ? -dy : dy) * ratio;
      const limit = Math.min(
        left ? x + w : width - x,
        top ? y * ratio + w : (height - y) * ratio
      );
      const target = frame.children[0].getBoundingClientRect().height;
      const minimum =
        Math.max(1, (target * width) / image.getBoundingClientRect().width) *
        ratio;
      const size = Math.min(limit, Math.max(Math.min(w, minimum), w + delta));
      box = {
        x: left ? x + w - size : x,
        y: top ? y + (w - size) / ratio : y,
        w: size,
      };
    }

    /** @type {{id: number, x: number, y: number, box: typeof box, corner?: string} | undefined} */
    let drag;
    frame.addEventListener(
      "pointerdown",
      (event) => {
        if (
          drag ||
          event.button !== 0 ||
          !(event.target instanceof HTMLElement)
        )
          return;
        frame.setPointerCapture(event.pointerId);
        drag = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          box,
          corner: event.target.dataset.corner,
        };
      },
      { signal }
    );
    frame.addEventListener(
      "pointermove",
      (event) => {
        if (drag?.id !== event.pointerId) return;
        const scale = width / image.getBoundingClientRect().width;
        adjust(
          drag.box,
          (event.clientX - drag.x) * scale,
          (event.clientY - drag.y) * scale,
          drag.corner
        );
        draw(false);
      },
      { signal }
    );
    frame.addEventListener(
      "pointercancel",
      (event) => {
        if (drag?.id === event.pointerId) box = drag.box;
      },
      { signal }
    );
    frame.addEventListener(
      "lostpointercapture",
      (event) => {
        if (drag?.id !== event.pointerId) return;
        drag = undefined;
        draw();
      },
      { signal }
    );

    frame.addEventListener(
      "keydown",
      (event) => {
        if (!(event.target instanceof HTMLElement)) return;
        const step = event.shiftKey ? 10 : 1;
        const dx =
          event.key === "ArrowRight"
            ? step
            : event.key === "ArrowLeft"
              ? -step
              : 0;
        const dy =
          event.key === "ArrowDown"
            ? step
            : event.key === "ArrowUp"
              ? -step
              : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        if (drag) return;
        adjust(
          box,
          dx,
          dy,
          event.target.dataset.corner ??
            (event.altKey ? "bottom right" : undefined)
        );
        draw();
      },
      { signal }
    );

    apply.addEventListener(
      "click",
      () => {
        const { x, y, w } = box;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w));
        canvas.height = Math.max(1, Math.round(w / ratio));
        const context = canvas.getContext("2d");
        if (!context) {
          status.className = "";
          status.textContent =
            "Couldn’t crop this image. Try a smaller selection.";
          return;
        }
        context.drawImage(
          image,
          x,
          y,
          w,
          w / ratio,
          0,
          0,
          canvas.width,
          canvas.height
        );
        on_crop(canvas);
      },
      { signal }
    );
  }

  return () => {
    controller.abort();
    // Keep the image in place until the closing dialog finishes fading.
    apply.disabled = true;
  };
}
