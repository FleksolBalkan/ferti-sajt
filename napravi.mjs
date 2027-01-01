// Sklapa sajt na više jezika: strane/<jezik>/*.html + delovi/osnova.html + delovi/jezici.json -> docs/
//   srpski -> docs/, mađarski -> docs/hu/, rumunski -> docs/ro/ (folder iz jezici.json)
// Pokretanje:  node napravi.mjs
// Svaka strana počinje komentarom sa podacima:  <!--{"naslov":"…","opis":"…"}-->
//   neobavezno: "dodatno" (HTML u <head>, npr. JSON-LD; {{ADRESA_SAJTA}} u njemu = puna adresa sajta), "noindex": true
// BreadcrumbList (JSON-LD) pravi se sam iz mrvica strane (<ol class="mrvice">); strana bez mrvica dobija Početna (+ naslov).
// sitemap.xml lastmod = datum poslednje izmene izvorne strane strane/<jezik>/<ime> (git commit; neuneta izmena = datum fajla).
// U osnova.html: {{T:kljuc}} = tekst iz jezici.json, {{KOREN}} = put do korena sajta ('' ili '../').
// docs/ se pri svakom pokretanju pravi iznova — ne menjati ga ručno. Fajlovi koji moraju u koren objave
// (robots.txt, verifikacija za Google…) idu u staticno/; docs/CNAME (domen na GitHub Pages) se čuva sam.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, cpSync, renameSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Adresa sajta kad dobije domen (npr. 'https://www.fertishop.rs/'). Dok je prazna, nema canonical/og:url/og:image/hreflang.
// Od 13.11.2026 sopstveni domen ferti-shop.com (Render custom domain); fertishop.onrender.com i dalje radi.
// canonical, hreflang, og:url, sitemap.xml i robots.txt se prave iz ove adrese.
const ADRESA_SAJTA = process.env.ADRESA_SAJTA || 'https://ferti-shop.com/';
const ZA_SITEMAP = [];   // { loc, alternates: [{lang, href}], lastmod }
// Koren sajta na hostingu — za stranu 404, koja se prikazuje na bilo kojoj dubini adrese.
// '/' za sopstveni domen ili Render; '/ime-repoa/' za GitHub Pages projektnu stranu bez domena.
const BAZA = process.env.BAZA || '/';

const koren = dirname(fileURLToPath(import.meta.url));
const izlaz = join(koren, 'docs');
const novo = join(koren, 'docs.novo');
const osnova = readFileSync(join(koren, 'delovi', 'osnova.html'), 'utf8');
const jezici = JSON.parse(readFileSync(join(koren, 'delovi', 'jezici.json'), 'utf8'));
// FS5: baner + obrazac „Zatražite ponudu” — {{PONUDA_OBRAZAC}} u osnova.html (prozor) i u strani ponuda.html (deo strane).
// Strana sa "bezProzora": true u zaglavlju nema ni prozor ni trake (osnova: <!-- FS2 prozor -->…, <!-- FS2 traka -->…).
const PONUDA = readFileSync(join(koren, 'delovi', 'ponuda-obrazac.html'), 'utf8');
// FS6: polje „Kultura” samo na strani /ponuda (iz prozora ga je vlasnik izbacio 9.11.); vrednosti se šalju na srpskom (sajt.js)
const KULTURA = `          <label class="upit__kada">{{T:f_kultura}}<select name="kultura" data-kulture="{{T:f_kulture}}"><option value="">{{T:f_kultura_prazno}}</option></select></label>`;
const ponudaDeo = (h, obrazac, slika) => PONUDA.replaceAll('{{PP_H}}', h).replaceAll('{{PP_OBRAZAC}}', obrazac).replaceAll('{{PP_SLIKA}}', slika)
  .replace('{{PP_KULTURA}}', () => (obrazac === 'strana' ? KULTURA : ''));
const godina = String(new Date().getFullYear());
// {{VERZIJA}}: otisak stila i skripti — posle izmene pregledač i CDN uzimaju novi fajl (ne stari iz keša)
const VERZIJA = createHash('sha256').update(['css/stil.css', 'js/sajt.js', 'js/oblacic.js'].map(f => readFileSync(join(koren, 'staticno', f), 'utf8')).join('\n')).digest('hex').slice(0, 10);
const GLAVNI = 'sr';

const escAtr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const putDo = (j, ime) => (jezici[j].folder ? jezici[j].folder + '/' : '') + ime;   // od korena sajta

// 1) pročitaj i proveri sve strane svih jezika pre nego što se išta dira
const strane = {};
for (const j of Object.keys(jezici)) {
  const dir = join(koren, 'strane', j);
  if (!existsSync(dir)) { if (j === GLAVNI) throw new Error(`nema foldera strane/${j}`); strane[j] = []; continue; }
  strane[j] = readdirSync(dir).filter(f => f.endsWith('.html')).map(ime => {
    const sirovo = readFileSync(join(dir, ime), 'utf8');
    const m = sirovo.match(/^\s*<!--(\{[\s\S]*?\})-->\s*/);
    if (!m) throw new Error(`${j}/${ime}: nema zaglavlja <!--{"naslov":…}-->`);
    let podaci;
    try { podaci = JSON.parse(m[1]); } catch (e) { throw new Error(`${j}/${ime}: neispravan JSON u zaglavlju — ${e.message}`); }
    if (typeof podaci.naslov !== 'string' || !podaci.naslov.trim()) throw new Error(`${j}/${ime}: nedostaje "naslov"`);
    if (typeof podaci.opis !== 'string' || !podaci.opis.trim()) throw new Error(`${j}/${ime}: nedostaje "opis"`);
    return { ime, podaci, sadrzaj: sirovo.slice(m[0].length) };
  });
}
const ima = (j, ime) => strane[j].some(s => s.ime === ime);

// lastmod za sitemap: datum poslednjeg commita izvorne strane; ako fajl ima neunetu izmenu (ili git nije dostupan) — datum fajla.
// Tako strane koje nisu menjane zadržavaju stari datum, a ne dobijaju datum svakog builda.
const lokalniDatum = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function datumIzmene(put) {
  const rel = put.slice(koren.length + 1).replace(/\\/g, '/');
  try {
    const git = a => execFileSync('git', a, { cwd: koren, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!git(['status', '--porcelain', '--', rel])) {
      const d = git(['log', '-1', '--format=%cs', '--', rel]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    }
  } catch { /* nema gita — datum fajla */ }
  return lokalniDatum(statSync(put).mtime);
}

// BreadcrumbList iz mrvica strane: <ol class="mrvice"><li><a href="index.html">Početna</a></li>…<li aria-current="page">Strana</li></ol>
const bezOznaka = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
const pocetnaIme = {};
for (const j of Object.keys(jezici)) {
  for (const s of strane[j]) {
    const m = s.sadrzaj.match(/<ol class="mrvice"[^>]*>\s*<li><a href="index\.html">([^<]+)<\/a>/);
    if (m) { pocetnaIme[j] = bezOznaka(m[1]); break; }
  }
}
function mrviceLD(j, ime, podaci, sadrzaj) {
  const adr = h => ADRESA_SAJTA + putDo(j, h === 'index.html' ? '' : h.replace(/^index\.html(?=#)/, ''));
  const stavke = [];
  const m = sadrzaj.match(/<ol class="mrvice"[^>]*>([\s\S]*?)<\/ol>/);
  if (m) {
    for (const li of m[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)) {
      const a = li[1].match(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      stavke.push(a ? { name: bezOznaka(a[2]), item: adr(a[1]) } : { name: bezOznaka(li[1]), item: adr(ime) });
    }
  } else {
    stavke.push({ name: pocetnaIme[j] || jezici[j].t.pocetna_strana, item: adr('index.html') });
    if (ime !== 'index.html') stavke.push({ name: podaci.naslov, item: adr(ime) });
  }
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: stavke.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.name, item: s.item })) };
  return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
}

// ── Naslovna kompozicija: fotografija + zeleni talas + okrugla slika + šestougaone ikone (delovi/naslovne.json).
// Tekst (naslov, uvod, mrvice, dugmad) ostaje u strani — uzima se iz postojeće sekcije .hero ili .traka-strane.
const naslovne = JSON.parse(readFileSync(join(koren, 'delovi', 'naslovne.json'), 'utf8'));
const SIMBOL = {
  kap: '<path d="M30 13s-8 9-8 15a8 8 0 0 0 16 0c0-6-8-15-8-15z" fill="none" stroke="#fff" stroke-width="2.2"/>',
  list: '<path d="M21 34c0-11 7-18 19-19-1 12-8 19-19 19zM21 34l10-10" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  dron: '<g fill="none" stroke="#fff" stroke-width="2"><rect x="26" y="23" width="8" height="6" rx="1.5"/><path d="M26 24l-6-4M34 24l6-4M26 28l-6 4M34 28l6 4"/><ellipse cx="19" cy="19" rx="5" ry="1.6"/><ellipse cx="41" cy="19" rx="5" ry="1.6"/><ellipse cx="19" cy="33" rx="5" ry="1.6"/><ellipse cx="41" cy="33" rx="5" ry="1.6"/></g>',
  senzor: '<g fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"><path d="M20 22a14 14 0 0 1 20 0M23.5 26a9 9 0 0 1 13 0M27 30a4 4 0 0 1 6 0"/><circle cx="30" cy="34" r="1.6" fill="#fff"/></g>',
  kamion: '<g fill="none" stroke="#fff" stroke-width="2"><path d="M16 20h17v12H16zM33 24h6l4 4v4H33"/><circle cx="21" cy="34" r="2.5"/><circle cx="38" cy="34" r="2.5"/></g>',
};
function ikona(n) {
  const unutra = SIMBOL[n] || `<text x="30" y="32" text-anchor="middle" font-size="17" font-weight="800" fill="#fff" font-family="Arial,sans-serif">${n}</text>`;
  return `<svg viewBox="0 0 60 52" aria-hidden="true" focusable="false"><path d="M15 1h30l14 25-14 25H15L1 26z" fill="rgba(20,48,31,.35)" stroke="#fff" stroke-width="1.6"/>${unutra}</svg>`;
}
function slikaIliMesto(klasa, put, opis, KOREN, pozicija) {
  if (put) return `<div class="${klasa}" style="background-image:url('${KOREN}${put}')${pozicija ? ';background-position:' + pozicija : ''}" aria-hidden="true"></div>`;
  return `<div class="${klasa} mesto-za-sliku" aria-hidden="true"><span>📷 Fotografija: ${escAtr(opis || '—')}</span></div>`;
}
function naslovna(ime, sadrzaj, KOREN) {
  const c = naslovne[ime];
  if (!c) return sadrzaj;
  let tekst = null, labela = '';
  const mHero = sadrzaj.match(/<section class="hero"[^>]*>\s*<div class="okvir">\s*<div class="hero__sadrzaj">([\s\S]*?)<\/div>\s*<\/div>\s*<\/section>/);
  const mTraka = sadrzaj.match(/<section class="traka-strane">\s*<div class="okvir">([\s\S]*?)<\/div>\s*<\/section>/);
  const m = mHero || mTraka;
  if (!m) return sadrzaj;
  tekst = m[1];
  const h1 = tekst.match(/<h1[^>]*id="([^"]+)"/);
  if (h1) labela = ` aria-labelledby="${h1[1]}"`;
  const ikone = (c.ikone || []).length ? `<div class="naslovna__ikone" aria-hidden="true">${c.ikone.map(ikona).join('')}</div>` : '';
  const blok = `<section class="naslovna${c.pocetna ? ' naslovna--pocetna' : ''}"${labela}>
  ${slikaIliMesto('naslovna__foto', c.slika, c.slikaOpis, KOREN, c.pozicija)}
  ${ikone}
  <div class="naslovna__telo">
    <svg class="naslovna__talas" viewBox="0 0 1440 140" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M0 140V70C240 10 520 0 760 40s520 70 680 10v90z" fill="#c9cc3f"/>
      <path d="M0 140V88C250 30 520 22 760 60s520 64 680 6v74z" fill="#2f6b2a"/>
    </svg>
    ${c.krug !== undefined && (c.krug || c.krugOpis) ? slikaIliMesto('naslovna__krug', c.krug, c.krugOpis, KOREN) : ''}
    <div class="okvir naslovna__tekst">${tekst}</div>
    <svg class="naslovna__dno" viewBox="0 0 1440 60" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 60V40C300 0 600 0 900 26s400 30 540 0v34z" fill="#c9cc3f"/></svg>
  </div>
</section>`;
  return sadrzaj.replace(m[0], () => blok);
}

// 2) sklopi u privremeni folder
rmSync(novo, { recursive: true, force: true });
mkdirSync(novo, { recursive: true });
cpSync(join(koren, 'staticno'), novo, { recursive: true });

let ukupno = 0;
for (const j of Object.keys(jezici)) {
  const J = jezici[j];
  const KOREN = J.folder ? '../' : '';
  const dirIzlaz = J.folder ? join(novo, J.folder) : novo;
  mkdirSync(dirIzlaz, { recursive: true });

  for (const { ime, podaci, sadrzaj } of strane[j]) {
    if (ime === '404.html' && j !== GLAVNI) continue;
    // birač jezika: ista strana na drugom jeziku (ili njegova početna ako prevod te strane ne postoji)
    const veze = Object.keys(jezici).filter(k => strane[k].length).map(k => {
      const cilj = ima(k, ime) ? ime : 'index.html';
      const href = KOREN + putDo(k, cilj);
      const tren = k === j ? ' aria-current="true"' : '';
      return `<a href="${href}" lang="${jezici[k].lang}" hreflang="${jezici[k].lang}"${tren}><span aria-hidden="true">${jezici[k].kod}</span><span class="vidljivo-citacu">${jezici[k].naziv}</span></a>`;
    }).join('');
    const izborJezika = `<nav class="jezici" aria-label="${escAtr(J.t.jezik)}">${veze}</nav>`;

    const url = ADRESA_SAJTA ? ADRESA_SAJTA + putDo(j, ime === 'index.html' ? '' : ime) : '';
    let meta = '';
    let ldMrvice = '';
    if (url && !podaci.noindex) {
      ldMrvice = mrviceLD(j, ime, podaci, sadrzaj);
      meta = `<link rel="canonical" href="${escAtr(url)}">\n<meta property="og:url" content="${escAtr(url)}">\n` +
        // nova slika za pregled linka (vlasnik 25.11.2026): og.jpg sa ?v=2 da Viber/FB uzmu novu; stari img/og.png ostaje na sajtu (keš), ali se više ne koristi
        `<meta property="og:image" content="${escAtr(ADRESA_SAJTA)}img/og.jpg?v=2">\n<meta property="og:image:width" content="1200">\n` +
        `<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n` +
        Object.keys(jezici).filter(k => ima(k, ime)).map(k =>
          `<link rel="alternate" hreflang="${jezici[k].lang}" href="${escAtr(ADRESA_SAJTA + putDo(k, ime === 'index.html' ? '' : ime))}">`).join('\n') +
        (ima(GLAVNI, ime) ? `\n<link rel="alternate" hreflang="x-default" href="${escAtr(ADRESA_SAJTA + putDo(GLAVNI, ime === 'index.html' ? '' : ime))}">` : '');
      ZA_SITEMAP.push({ loc: url, lastmod: datumIzmene(join(koren, 'strane', j, ime)), alternates: Object.keys(jezici).filter(k => ima(k, ime)).map(k => ({ lang: jezici[k].lang, href: ADRESA_SAJTA + putDo(k, ime === 'index.html' ? '' : ime) })) });
    }

    // funkcije kao zamena: znak $ u tekstu se ne tumači kao poseban obrazac
    // tekstovi iz biltena postoje samo na srpskom, pa je i mali link na dnu samo na srpskim stranama (vlasnik 1.1.2027)
    let osn = j === GLAVNI ? osnova.replace(/<!-- \/?SAMO SR -->/g, '') : osnova.replace(/<!-- SAMO SR -->[\s\S]*?<!-- \/SAMO SR -->/g, '');
    if (podaci.bezProzora) osn = osn.replace(/<!-- FS2 prozor -->[\s\S]*?<!-- \/FS2 prozor -->/, '').replace(/<!-- FS2 traka -->[\s\S]*?<!-- \/FS2 traka -->/, '');
    osn = osn.replace('{{PONUDA_OBRAZAC}}', () => ponudaDeo('h2', 'prozor', 'loading="lazy"'))
      .replace('{{SADRZAJ}}', () => naslovna(ime, sadrzaj, KOREN).replace('{{PONUDA_OBRAZAC}}', () => ponudaDeo('h1', 'strana', 'fetchpriority="high"')));
    let html = osn
      .replace(/\{\{T:([a-z_]+)\}\}/g, (_, k) => {
        const v = J.t[k] ?? jezici[GLAVNI].t[k];
        if (v == null) throw new Error(`jezici.json: nema teksta "${k}"`);
        return escAtr(v);
      })
      .replaceAll('{{NASLOV}}', () => escAtr(podaci.naslov))
      .replaceAll('{{OPIS}}', () => escAtr(podaci.opis))
      .replaceAll('{{LANG}}', () => J.lang)
      .replaceAll('{{JEZIK}}', () => j)
      .replaceAll('{{OG_LOCALE}}', () => J.og)
      .replaceAll('{{KOREN}}', () => KOREN)
      .replaceAll('{{GODINA}}', () => godina)
      .replaceAll('{{VERZIJA}}', () => VERZIJA)
      .replace('{{JEZICI}}', () => izborJezika)
      .replace('{{DODATNO_ZAGLAVLJE}}', () => [meta, (podaci.dodatno || '').replaceAll('{{ADRESA_SAJTA}}', ADRESA_SAJTA), ldMrvice].filter(Boolean).join('\n'));
    // stavka menija za ovu stranu dobija aria-current
    html = html.split(`<a class="meni-veza" href="${ime}"`).join(`<a class="meni-veza" href="${ime}" aria-current="page"`);
    if (podaci.noindex) html = html.replace('</title>', '</title>\n<meta name="robots" content="noindex">');
    // 404 se servira na bilo kojoj dubini adrese — relativne putanje vode od korena sajta
    if (ime === '404.html') {
      html = html.replace(/(\s(?:href|src))="(?![a-z][a-z0-9+.-]*:|#|\/)([^"]*)"/gi, (_, a, u) => `${a}="${BAZA}${u}"`);
    }
    const ostalo = html.match(/\{\{[A-Z_]+(?::[a-z_]+)?\}\}/);
    if (ostalo) throw new Error(`${j}/${ime}: ostao nezamenjen ${ostalo[0]}`);

    writeFileSync(join(dirIzlaz, ime), html);
    ukupno++;
  }
  console.log(`✓ ${j}: ${strane[j].length} strana`);
}
writeFileSync(join(novo, '.nojekyll'), '');
// sitemap.xml (sve strane na sva tri jezika, sa hreflang alternativama) i robots.txt — ako ih staticno/ ne daje ručno
if (ADRESA_SAJTA && ZA_SITEMAP.length) {
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    ZA_SITEMAP.map(u => `  <url>\n    <loc>${escAtr(u.loc)}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n` +
      u.alternates.map(a => `    <xhtml:link rel="alternate" hreflang="${a.lang}" href="${escAtr(a.href)}"/>`).join('\n') + `\n  </url>`).join('\n') + '\n</urlset>\n';
  if (!existsSync(join(novo, 'sitemap.xml'))) writeFileSync(join(novo, 'sitemap.xml'), sitemap);
  if (!existsSync(join(novo, 'robots.txt'))) writeFileSync(join(novo, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${ADRESA_SAJTA}sitemap.xml\n`);
}
if (existsSync(join(izlaz, 'CNAME')) && !existsSync(join(novo, 'CNAME'))) cpSync(join(izlaz, 'CNAME'), join(novo, 'CNAME'));

// 3) tek kad je sve sklopljeno, zameni docs/
rmSync(izlaz, { recursive: true, force: true });
renameSync(novo, izlaz);
console.log(`Gotovo: ${ukupno} strana u docs/` + (ADRESA_SAJTA ? ` (adresa ${ADRESA_SAJTA})` : ''));
