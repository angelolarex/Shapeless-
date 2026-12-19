/* ===========================================================================
   SHAPELESS — Carrello
   ---------------------------------------------------------------------------
   Motore condiviso da schede prodotto, configuratore 3D, carrello e cassa.
   Lo stato vive nel browser del cliente (localStorage): il carrello sopravvive
   alla chiusura della scheda e al riavvio del computer, senza che nessuno
   debba registrarsi.

   Tre chiavi salvate:
     shapeless_cart_v2     gli articoli
     shapeless_cliente_v1  i dati di chi ha gia' comprato (per riempire la
                           cassa al volo la volta dopo — niente account)
     shapeless_ordine_v1   l'ultimo ordine confermato, per la pagina di grazie

   I prezzi NON stanno qui: stanno in shop-config.js.
   =========================================================================== */

(function (window, document) {

  var CART_KEY    = 'shapeless_cart_v2';
  var CLIENTE_KEY = 'shapeless_cliente_v1';
  var ORDINE_KEY  = 'shapeless_ordine_v1';
  var CART_KEY_V1 = 'shapeless_cart_v1';   // versione precedente, da recuperare

  function cfg() { return window.ShapelessConfig; }

  /* --------------------------------------------------------- lettura/scrittura */

  function leggi(chiave, fallback) {
    try {
      var raw = localStorage.getItem(chiave);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function scrivi(chiave, valore) {
    try { localStorage.setItem(chiave, JSON.stringify(valore)); }
    catch (e) { /* navigazione privata o spazio esaurito: si prosegue lo stesso */ }
  }

  /* Allinea prezzo e nome al listino attuale (shop-config.js): chi aveva messo
     un articolo nel carrello prima di un cambio prezzo non vede cifre vecchie.
     Il prezzo vero lo calcola comunque il Worker, questo e' solo la vista. */
  function alListino(cart) {
    var P = (cfg() && cfg().prodotti) || null;
    if (!P || !cart) return cart;
    cart.forEach(function (i) {
      var p = P[i.id];
      if (p && typeof p.prezzo === 'number') { i.prezzo = p.prezzo; if (p.nome) i.nome = p.nome; }
    });
    return cart;
  }

  function getCart() {
    var cart = leggi(CART_KEY, null);
    if (cart) return alListino(cart);

    // Migrazione dalla versione 1: chi aveva gia' articoli nel carrello non li perde.
    var vecchio = leggi(CART_KEY_V1, null);
    if (vecchio && vecchio.length) {
      scrivi(CART_KEY, vecchio);
      return vecchio;
    }
    return [];
  }

  function saveCart(cart) {
    scrivi(CART_KEY, cart);
    updateBadges();
    document.dispatchEvent(new CustomEvent('carrello:cambiato', { detail: { cart: cart } }));
    return cart;
  }

  /* ------------------------------------------------------------- articoli */

  /* item atteso: { id, nome, prezzo, immagine, colore, coloreHex } */
  function addToCart(item, qty) {
    qty = parseInt(qty, 10) || 1;
    var cart = getCart();
    var hex  = (item.coloreHex || '').toLowerCase();

    // Stesso vaso ma colore diverso = riga diversa. Sono due oggetti distinti,
    // e vederli separati nel carrello evita l'errore di consegna piu' comune.
    var esistente = null;
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].id === item.id && (cart[i].coloreHex || '').toLowerCase() === hex) {
        esistente = cart[i]; break;
      }
    }

    if (esistente) {
      esistente.qty += qty;
    } else {
      cart.push({
        id:        item.id,
        nome:      item.nome,
        prezzo:    parseFloat(item.prezzo),
        immagine:  item.immagine,
        colore:    item.colore || '',
        coloreHex: item.coloreHex || '',
        qty:       qty
      });
    }
    return saveCart(cart);
  }

  function updateQty(index, qty) {
    var cart = getCart();
    if (!cart[index]) return cart;
    qty = parseInt(qty, 10);
    if (isNaN(qty) || qty < 1) qty = 1;
    if (qty > 20) qty = 20;
    cart[index].qty = qty;
    return saveCart(cart);
  }

  function removeItem(index) {
    var cart = getCart();
    cart.splice(index, 1);
    return saveCart(cart);
  }

  function clearCart() { return saveCart([]); }

  function cartCount() {
    return getCart().reduce(function (s, i) { return s + i.qty; }, 0);
  }

  function cartTotal() {
    return getCart().reduce(function (s, i) { return s + i.qty * i.prezzo; }, 0);
  }

  /* ---------------------------------------------------------------- conti */

  /* Restituisce tutte le cifre della cassa in un colpo solo, cosi' carrello e
     checkout non possono mai mostrare totali diversi. */
  function calcolaTotali(codicePaese) {
    var C = cfg();
    var subtotale = cartTotal();
    var vuoto = subtotale <= 0;

    var zona = codicePaese ? C.zonaPerPaese(codicePaese) : null;
    var soglia = zona && zona.sogliaGratis !== undefined
               ? zona.sogliaGratis : C.spedizione.sogliaGratis;
    var gratis = soglia !== null && subtotale >= soglia;
    var spedizione = (vuoto || !zona) ? null : (gratis ? 0 : zona.costo);

    var totale = subtotale + (spedizione || 0);

    // Scorporo dell'IVA, solo per mostrarla nel riepilogo
    var imponibile = null, iva = null;
    if (C.iva.regime === 'inclusa') {
      imponibile = totale / (1 + C.iva.aliquota);
      iva = totale - imponibile;
    } else if (C.iva.regime === 'esclusa') {
      imponibile = totale;
      iva = totale * C.iva.aliquota;
      totale = imponibile + iva;
    }

    return {
      subtotale:      subtotale,
      spedizione:     spedizione,
      spedizioneGratis: gratis,
      mancaAGratis:   soglia === null ? null : Math.max(0, soglia - subtotale),
      sogliaZona:     soglia,
      imponibile:     imponibile,
      iva:            iva,
      totale:         totale,
      zona:           zona,
      articoli:       cartCount()
    };
  }

  /* ------------------------------------------------------- cliente e ordine */

  function getCliente()      { return leggi(CLIENTE_KEY, null); }
  function saveCliente(c)    { scrivi(CLIENTE_KEY, c); return c; }
  function dimenticaCliente(){ try { localStorage.removeItem(CLIENTE_KEY); } catch (e) {} }

  function saveOrdine(o)     { scrivi(ORDINE_KEY, o); return o; }
  function getOrdine()       { return leggi(ORDINE_KEY, null); }

  /* Numero d'ordine leggibile: SHP-260909-4821 */
  function nuovoNumeroOrdine() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return 'SHP-' + String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) +
           '-' + String(Math.floor(1000 + Math.random() * 9000));
  }

  /* L'immagine da mostrare per una riga di carrello: il disegno tecnico se
     il prodotto ce l'ha, altrimenti il render del colore, altrimenti la foto.
     La risolvo QUI e non quando l'articolo viene aggiunto, cosi' anche i
     carrelli gia' aperti nel browser di qualcuno prendono l'immagine nuova
     senza che debbano svuotare niente. */
  function immagineDi(item) {
    return cfg().disegno(item.id) ||
           cfg().immagine(item.id, item.coloreHex) ||
           item.immagine;
  }

  /* ------------------------------------------------------------ formattazione */

  function formatPrice(n) {
    if (n === null || n === undefined) return '—';
    return '€ ' + Number(n).toFixed(2).replace('.', ',');
  }

  /* Data di consegna mostrata al cliente: giorni di produzione + i giorni
     MASSIMI di viaggio della zona (Italia se non si sa il paese). Una data
     sola, gia' comprensiva di tutto: il cliente non deve fare somme. */
  /* Festivita' nazionali italiane: nei giorni festivi non si produce e il
     corriere non consegna, quindi non vanno contati come giorni lavorativi.
     Pasquetta e' calcolata (calendario gregoriano). */
  function festivoIT(d) {
    var md = ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    if (['01-01','01-06','04-25','05-01','06-02','08-15','11-01','12-08','12-25','12-26'].indexOf(md) !== -1) return true;
    var y = d.getFullYear();
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, dd = Math.floor(b / 4), e = b % 4,
        f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
        h = (19 * a + b - dd - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
        l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
        mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
    var pasquetta = new Date(y, mese - 1, giorno + 1);
    return d.getMonth() === pasquetta.getMonth() && d.getDate() === pasquetta.getDate();
  }

  function dataConsegna(codicePaese) {
    var C = cfg();
    var viaggio = 3;
    try {
      var z = C.zonaPerPaese(codicePaese || 'IT');
      var m = String(z && z.giorni || '').match(/(\d+)\s*$/);
      if (m) viaggio = parseInt(m[1], 10);
    } catch (e) {}
    var giorni = C.produzione.giorniLavorativi + viaggio;
    var d = new Date();
    var aggiunti = 0;
    while (aggiunti < giorni) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6 && !festivoIT(d)) aggiunti++;
    }
    /* la data si scrive nella lingua scelta dal visitatore (pulsante EN) */
    var lingua = 'it-IT';
    try { if (localStorage.getItem('shapeless_lang') === 'en') lingua = 'en-GB'; } catch (e) {}
    return d.toLocaleDateString(lingua, { day: 'numeric', month: 'long' });
  }

  /* --------------------------------------------------------------- pastiglia */

  function updateBadges() {
    var n = cartCount();
    document.querySelectorAll('.cart-badge').forEach(function (b) {
      b.textContent = n;
      b.style.display = n > 0 ? 'inline-flex' : 'none';
    });
    document.querySelectorAll('[data-cart-count]').forEach(function (b) {
      b.textContent = n;
    });
    document.querySelectorAll('[data-cart-hide-if-empty]').forEach(function (b) {
      b.style.display = n > 0 ? '' : 'none';
    });
  }

  /* ------------------------------------------------------------------ avviso
     Conferma visibile dopo "aggiungi al carrello". Senza, il cliente clicca,
     non succede niente di evidente, e clicca di nuovo: e' il difetto piu'
     frequente nei carrelli fatti in casa. */

  function avviso(testo, azione) {
    var vecchio = document.querySelector('.shp-toast');
    if (vecchio) vecchio.remove();

    var t = document.createElement('div');
    t.className = 'shp-toast';
    t.innerHTML = '<span class="shp-toast-check" aria-hidden="true"></span>' +
                  '<div class="shp-toast-txt">' + testo + '</div>' +
                  (azione ? '<a class="shp-toast-cta" href="' + azione.href + '">' +
                            azione.testo + '</a>' : '');
    document.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('visibile'); });

    setTimeout(function () {
      t.classList.remove('visibile');
      setTimeout(function () { t.remove(); }, 350);
    }, 4800);
  }

  /* ------------------------------------------------ pagamento rimasto a meta'
     Con Klarna (e a volte PayPal o le banche) sul telefono si apre l'APP del
     servizio. Finito il pagamento l'app riapre Stripe in una finestrina
     separata, che non ritrova la sessione e mostra "Something went wrong":
     il cliente ha pagato ma non vede la pagina di grazie.
     Quella pagina e' di Stripe e non si puo' cambiare. Qui si rimedia: la
     cassa salva l'ordine con stato 'in-pagamento' e l'id della sessione.
     Appena il cliente torna su una qualsiasi pagina del sito (o rientra
     nella scheda della cassa) chiediamo al servizio pagamenti com'e' finita:
     se e' pagato lo portiamo alla pagina di grazie, che svuota il carrello e
     segna l'ordine come 'pagato' (cosi' il controllo non si ripete). */

  var controlloInCorso = false;

  function controllaPagamentoInSospeso() {
    if (controlloInCorso) return;
    if (/ordine-ricevuto\.html$/.test(location.pathname)) return;
    var o = getOrdine();
    if (!o || o.stato !== 'in-pagamento' || !/^cs_(test|live)_/.test(o.sessione || '')) return;
    var eta = Date.now() - new Date(o.data).getTime();
    if (!(eta < 2 * 24 * 3600 * 1000)) return;          // oltre due giorni non si insiste
    var c = cfg();
    if (!c || !c.pagamenti || !c.pagamenti.endpoint) return;

    controlloInCorso = true;
    var base = c.pagamenti.endpoint.replace(/\/crea-sessione$/, '');
    fetch(base + '/stato-sessione?id=' + encodeURIComponent(o.sessione))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return;
        if (s.stato === 'complete') {
          location.replace('ordine-ricevuto.html?sessione=' + encodeURIComponent(o.sessione));
        } else if (s.stato === 'expired') {
          o.stato = 'scaduto';
          saveOrdine(o);
        }
      })
      .catch(function () {})
      .then(function () { controlloInCorso = false; });
  }

  document.addEventListener('DOMContentLoaded', controllaPagamentoInSospeso);
  /* tornando indietro il browser puo' ripescare la pagina dalla memoria
     senza ricaricarla: pageshow scatta lo stesso */
  window.addEventListener('pageshow', function (e) { if (e.persisted) controllaPagamentoInSospeso(); });
  /* chiusa la finestrina di Stripe, il cliente rientra nella scheda del sito */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') controllaPagamentoInSospeso();
  });

  document.addEventListener('DOMContentLoaded', updateBadges);
  // Carrello aperto in due schede: la seconda si aggiorna da sola.
  window.addEventListener('storage', function (e) {
    if (e.key === CART_KEY) updateBadges();
  });

  window.ShapelessCart = {
    getCart: getCart,
    addToCart: addToCart,
    updateQty: updateQty,
    removeItem: removeItem,
    clearCart: clearCart,
    cartCount: cartCount,
    cartTotal: cartTotal,
    calcolaTotali: calcolaTotali,
    getCliente: getCliente,
    saveCliente: saveCliente,
    dimenticaCliente: dimenticaCliente,
    saveOrdine: saveOrdine,
    getOrdine: getOrdine,
    nuovoNumeroOrdine: nuovoNumeroOrdine,
    immagineDi: immagineDi,
    formatPrice: formatPrice,
    dataConsegna: dataConsegna,
    updateBadges: updateBadges,
    avviso: avviso
  };

})(window, document);
