// Réduit une photo (max 1600 px, JPEG) pour ne pas encombrer le téléphone ni la sauvegarde.
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Photo illisible.')); };
    img.src = url;
  });
}
export async function compress(file, max = 1600, quality = 0.72) {
  const img = await loadImage(file); // iOS applique l'orientation de la photo automatiquement
  const w = img.naturalWidth, h = img.naturalHeight;
  const sc = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * sc); c.height = Math.round(h * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(new Error('Photo non enregistrée.')), 'image/jpeg', quality));
}
