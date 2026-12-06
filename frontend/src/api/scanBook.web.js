function normalize(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function words(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [];
}

export function matchProduct(text, products) {
  const wanted = normalize(text);
  if (!wanted) return null;
  const ranked = products.map((product) => {
    const name = normalize(product.name);
    if (name === wanted) return { product, score: 1 };
    if (name.includes(wanted) || wanted.includes(name)) return { product, score: 0.85 };
    const wantedWords = words(text);
    const productWords = new Set(words(product.name));
    const overlap = wantedWords.filter((word) => productWords.has(word)).length;
    return { product, score: overlap / Math.max(wantedWords.length, productWords.size, 1) };
  }).sort((a, b) => b.score - a.score);
  return ranked[0]?.score >= 0.6 && ranked[0].score > (ranked[1]?.score || 0)
    ? ranked[0].product
    : null;
}

export async function scanBookPages() {
  throw new Error('Sales book scanning is available in the Android app only.');
}
