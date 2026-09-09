// Script de prueba para validar el scraping web y la extracción de datos
// Ejecutar con: node backend/scripts/test-scraper.mjs [URL_OPCIONAL]

const targetUrl = process.argv[2] || "https://www.uba.ar";

async function testScraping(url) {
  console.log(`\n========================================`);
  console.log(`PROBANDO SCRAPING EN: ${url}`);
  console.log(`========================================`);

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(10000),
    });

    console.log("Estado HTTP:", res.status);
    const html = await res.text();
    console.log("Longitud de HTML recibido:", html.length, "caracteres");

    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : "Sin título";
    console.log("Título extraído:", title);

    // Búsqueda de entidad en Wikipedia / Wikimedia
    let cleanQuery = title
      .replace(/UBA\s*/i, "Universidad de Buenos Aires ")
      .replace(/[^\w\s-áéíóúñÁÉÍÓÚÑ]/gi, "")
      .trim();

    console.log("\nBuscando fotos reales de la entidad en Wikipedia:", cleanQuery);
    const wikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      cleanQuery
    )}&gsrlimit=4&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
    
    const wikiRes = await fetch(wikiUrl);
    if (wikiRes.ok) {
      const wikiData = await wikiRes.json();
      const pages = wikiData.query?.pages;
      if (pages) {
        const wikiPhotos = Object.values(pages)
          .map((p) => p.thumbnail?.source)
          .filter((src) => src && !src.endsWith(".svg") && !src.includes(".svg."));
        console.log("Fotos encontradas:", wikiPhotos);
      } else {
        console.log("No se encontraron páginas en Wikipedia para esta entidad.");
      }
    }

    // Logo oficial con Google Favicons
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, "");
      console.log("\nLogo oficial (Google High-Res Favicon):", `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`);
    } catch {}

  } catch (e) {
    console.error("Error al obtener la página:", e.message);
  }
}

testScraping(targetUrl);
