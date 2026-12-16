export interface PromptImage {
  mediaType: "image/png";
  base64: string;
}
/** Validate before persisting or forwarding clipboard content. */
export function promptImages(value: unknown): PromptImage[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 4)
    throw Error("每次最多附带 4 张图片");
  return value.map((image) => {
    if (
      !image ||
      image.mediaType !== "image/png" ||
      typeof image.base64 !== "string" ||
      image.base64.length > 2800000 ||
      !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image.base64)
    )
      throw Error("图片格式不正确或超过 2 MB，请缩小后重新粘贴");
    return { mediaType: "image/png", base64: image.base64 };
  });
}
