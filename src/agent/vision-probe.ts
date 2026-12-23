import { randomInt } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
/** The expected order exists only in the PNG pixels, never in the model's text prompt. */
export function visionProbe() {
  const colors = [
    ["red", [255, 0, 0]],
    ["green", [0, 180, 0]],
    ["blue", [0, 0, 255]],
    ["yellow", [255, 255, 0]],
    ["black", [0, 0, 0]],
    ["white", [255, 255, 255]],
  ] as const;
  const order = [...colors];
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const width = 360,
    height = 60,
    stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      order[Math.floor(x / 60)][1].forEach((v, c) => {
        pixels[y * stride + 1 + x * 3 + c] = v;
      });
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name),
      length = Buffer.alloc(4),
      checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([length, type, data, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return {
    image: {
      mediaType: "image/png" as const,
      base64: Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(pixels)),
        chunk("IEND", Buffer.alloc(0)),
      ]).toString("base64"),
    },
    prompt:
      "Read the six color panels in the attached image from left to right. Reply only with the six English color names separated by commas. Use red, green, blue, yellow, black, white. Do not guess if the image is unavailable.",
    expected: order.map((c) => c[0]).join(","),
  };
}
