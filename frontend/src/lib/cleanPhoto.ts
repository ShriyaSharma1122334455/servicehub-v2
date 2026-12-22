// Redraws a photo before it's uploaded and saves it as a fresh JPEG. That
//   - drops the hidden data in the file: where it was taken (GPS), the phone
//     model, and notes from editing apps. Those notes are written in XML, which
//     the firewall in front of the live site mistakes for a script and blocks;
//   - shrinks it. A phone photo is 3 to 8 MB; at 1600 px it's a few hundred KB,
//     and the AI doesn't need more detail than that.
// If the browser can't do it, the original is sent as it is.

const MAX_SIDE = 1600;
const QUALITY = 0.85;

export async function cleanPhoto(file: File): Promise<File> {
  try {
    // from-image: phones store photos sideways plus a "rotate me" note. Apply
    // it now, since the note is about to be dropped.
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);

    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // JPEG has no transparency: see-through parts of a PNG become white
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();

    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", QUALITY));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
