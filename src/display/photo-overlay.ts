type PhotoRequest = { id: string; dataUrl: string };
type PhotoReply = { id: string; ok: boolean };

/** A temporary corner overlay leaves the player and its audio running. */
export function createPhotoOverlay(reply: (value: PhotoReply) => void) {
  let current: HTMLImageElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loading: HTMLImageElement | null = null;
  function clear() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (loading) {
      loading.onload = null;
      loading.onerror = null;
      loading.removeAttribute('src');
    }
    current?.remove();
    current = null;
    loading = null;
  }
  function show(request: PhotoRequest) {
    if (!request || typeof request.id !== 'string' || !request.id ||
        typeof request.dataUrl !== 'string' || request.dataUrl.length > 3 * 1024 * 1024 ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(request.dataUrl) || current || loading) {
      if (request && typeof request.id === 'string') reply({ id: request.id, ok: false });
      return;
    }
    const image = document.createElement('img');
    loading = image;
    image.alt = 'Photo shared by a singer';
    image.className = 'shared-singer-photo';
    const fail = () => {
      if (loading !== image) return;
      clear(); reply({ id: request.id, ok: false });
    };
    timer = setTimeout(fail, 5000);
    image.onload = () => {
      if (loading !== image) return;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      loading = null;
      current = image;
      document.body.append(image);
      reply({ id: request.id, ok: true });
      timer = setTimeout(clear, 10000);
    };
    image.onerror = fail;
    image.src = request.dataUrl;
  }
  return { show, clear };
}
