# image-cropper-css

Registry item `image-cropper-css` (files `styles/image-cropper-css.css`, `styles/image-cropper-css.js`; depends on `variables`, `dialog-css`, `button-css` and `field-css`). The same cropper as `image-cropper` for a page without React or Tailwind.

## Example

Import `styles/variables.css`, `styles/dialog-css.css`, `styles/button-css.css`, `styles/field-css.css` and `styles/image-cropper-css.css`. Keep the original for later edits.

```html
<img id="banner" src="/banner.jpg" alt="">
<button type="button" class="ds-btn ds-btn-secondary" id="edit">Crop banner</button>
<dialog class="ds-dialog ds-dialog-md" aria-labelledby="crop-title">
  <div class="ds-dialog-surface">
    <h2 class="ds-dialog-title" id="crop-title">Crop your banner</h2>
    <div class="ds-image-cropper"></div>
    <div class="ds-dialog-foot">
      <div class="ds-dialog-actions">
        <button type="button" class="ds-btn ds-btn-secondary" data-ds-cancel>Cancel</button>
        <button type="button" class="ds-btn ds-btn-primary" data-ds-apply disabled>Crop banner</button>
      </div>
    </div>
  </div>
</dialog>
<script type="module">
  import { image_cropper } from "./styles/image-cropper-css.js";

  const dialog = document.querySelector("dialog");
  const banner = document.querySelector("#banner");
  const src = banner.src;
  dialog.querySelector("[data-ds-cancel]").onclick = () => dialog.close();
  document.querySelector("#edit").onclick = () => {
    const off = image_cropper(dialog, {
      src,
      aspect: 4,
      on_crop(canvas) {
        banner.src = canvas.toDataURL();
        dialog.close();
      },
    });
    dialog.addEventListener("close", off, { once: true });
    dialog.showModal();
  };
</script>
```

## Behavior

- Call `image_cropper(root, { src, aspect, round, on_crop })` once per open. It fills the empty `ds-image-cropper` inside the root and enables the `data-ds-apply` button when the image loads. If loading fails, the dialog shows an error. Run the returned cleanup on close.
- `src` is an image URL. A remote server must allow anonymous CORS access. For a local file, keep its object URL until the last edit, then revoke it.
- `aspect` fixes width divided by height. Use `4`, `16 / 9` or `1` to match the field. Optional `round: true` shows a circle and returns a square.
- `on_crop` receives a new canvas at the selected source resolution. Use `canvas.toBlob()` for an upload. Cancel and Escape close without calling it.

## Accessibility and theming

Inside the `ds-crop-stage`, the `ds-crop-mask` dims the part outside the selection. Drag the `ds-crop-area` or any corner. Tab to the area and use the arrow keys to move it. Alt with an arrow key moves the bottom right corner. Tab to a corner and use the arrows to resize from there. Shift moves ten source pixels at a time. Keyboard instructions and a status region use `ds-sr-only`.

The dimming layer, crop edge and focus ring follow the theme. The sizes are in rem and follow the reader's browser font size. An embed can set `--ds-rem` on its root.
