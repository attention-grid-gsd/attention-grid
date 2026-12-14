// Draws a composite from its recipe: each fragment is the original tile image, clipped by the
// fragment's polygon, then placed, scaled and rotated. No cut-out files exist; only polygons.

const imgCache = new Map();
export function loadImage(src) {
  if (!imgCache.has(src)) {
    imgCache.set(src, new Promise((res) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    }));
  }
  return imgCache.get(src);
}

function tracePolygon(g, rings, scale, cx, cy) {
  g.beginPath();
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      const x = (r[i] - cx) * scale, y = (r[i + 1] - cy) * scale;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
  }
}

// recipe: {size, background, items:[{fragment_id, x, y, scale, rotation, z}]}
// fragments: Map<fragment id, {image, bbox, poly}>; srcFor(imageId) → tile URL.
// Draws onto `canvas` (resized to the recipe size × pixelRatio). Returns the number of fragments drawn.
export async function drawComposite(canvas, recipe, fragments, srcFor, { pixelRatio = 1 } = {}) {
  const size = recipe.size || 1080;
  canvas.width = Math.round(size * pixelRatio);
  canvas.height = Math.round(size * pixelRatio);
  const g = canvas.getContext('2d');
  g.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  g.fillStyle = recipe.background || '#fff';
  g.fillRect(0, 0, size, size);

  const items = [...recipe.items].sort((a, b) => a.z - b.z);
  const images = await Promise.all(items.map((it) => {
    const f = fragments.get(it.fragment_id);
    return f ? loadImage(srcFor(f.image)) : null;
  }));
  let drawn = 0;
  items.forEach((it, k) => {
    const f = fragments.get(it.fragment_id), img = images[k];
    if (!f || !img) return;
    const [bx, by, bw, bh] = f.bbox;
    const cx = bx + bw / 2, cy = by + bh / 2;
    g.save();
    g.translate(it.x, it.y);
    g.rotate((it.rotation * Math.PI) / 180);
    tracePolygon(g, f.poly, it.scale, cx, cy);
    g.clip();
    g.drawImage(img, -cx * it.scale, -cy * it.scale, it.scale, it.scale);
    g.restore();
    drawn++;
  });
  return drawn;
}
