// Carries the photo picked on the landing page over to the photo check page.
// Kept in memory only: a File can't go in the address, and the photo
// shouldn't be left behind in the browser's storage.
let pending: File | null = null;

export const setPendingPhoto = (file: File) => {
  pending = file;
};
export const getPendingPhoto = () => pending;
export const clearPendingPhoto = () => {
  pending = null;
};

/** What's wrong with a chosen photo, or null. The API checks again. */
export const photoProblem = (file: File): string | null => {
  if (!/^image\/(jpeg|png)$/i.test(file.type)) return "Please choose a JPEG or PNG photo.";
  if (file.size > 10 * 1024 * 1024) return "That photo is over 10 MB. Please choose a smaller one.";
  return null;
};
