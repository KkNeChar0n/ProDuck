import type { ClipboardEvent } from "react";
import { promptImages, type PromptImage } from "../../contracts/prompt-images";
export async function pasteImages(
  event: ClipboardEvent,
  current: PromptImage[],
  set: (images: PromptImage[]) => void,
  fail: (message: string) => void,
) {
  const files = Array.from(event.clipboardData.items)
    .filter((i) => i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f);
  if (!files.length) return;
  event.preventDefault();
  try {
    if (current.length + files.length > 4) throw Error("每次最多粘贴 4 张图片");
    const added: PromptImage[] = [];
    for (const file of files) {
      if (file.size > 20000000) throw Error("图片太大，请缩小后再粘贴");
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas
          .getContext("2d")!
          .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        added.push({
          mediaType: "image/png",
          base64: canvas.toDataURL("image/png").split(",")[1],
        });
      } finally {
        bitmap.close();
      }
    }
    set(promptImages([...current, ...added]));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}
export function ImageAttachments({
  images,
  onChange,
  disabled,
}: {
  images: PromptImage[];
  onChange: (images: PromptImage[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="prompt-images">
      {images.map((img, i) => (
        <div key={i}>
          <img
            src={`data:image/png;base64,${img.base64}`}
            alt={`描述附图 ${i + 1}`}
          />
          <button
            type="button"
            disabled={disabled}
            aria-label={`删除附图 ${i + 1}`}
            onClick={() => onChange(images.filter((_, n) => n !== i))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
