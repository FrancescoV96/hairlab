# 💈 Hairlab – Gestionale prenotazioni

Sito per prenotare da Hairlab, con listino prezzi, e un gestionale per il barbiere. Conferme e promemoria si inviano su WhatsApp con un tocco. Costo: **0 €**.

- **Pagina clienti** (`index.html`): listino, orari, prenotazione online, pulsante WhatsApp, evento sul calendario con promemoria.
- **Area barbiere** (`admin.html`): agenda, richieste da approvare, nuovo appuntamento, promemoria del giorno dopo, rubrica clienti, impostazioni (servizi, prezzi, barbieri, orari, ferie, testi dei messaggi).

## Funzioni extra
- Disdetta online dal link (nei messaggi e sul telefono del cliente), "Prenota di nuovo", elenco delle proprie prenotazioni.
- Area **Controllo**: prenotazioni online da verificare, da approvare, disdette dei clienti, prossimi 14 giorni.
- **Clienti da richiamare** con invito WhatsApp, **Statistiche** mensili, esportazione CSV per Excel.
- **Lista d'attesa**, segnalazione **non presentati** (dopo N assenze le prenotazioni online vanno approvate), **riepilogo del giorno** e numerino sull'icona dell'app.
- Installabile come app (Aggiungi a Home), **locandina A4 con QR** (`locandina.html`).

## Regole
- Un cliente (riconosciuto dal numero di cellulare) può prenotare online **1 appuntamento a settimana** con conferma automatica. Gli altri restano "Da approvare" finché il barbiere non li accetta. Il numero si cambia in Impostazioni → Negozio.
- Il barbiere può segnare appuntamenti senza limiti.

## Tecnologia
Pagine statiche su GitHub Pages più database Supabase (piano gratuito, UE). Dati protetti da Row Level Security: solo il **primo utente** creato in Supabase → Authentication può vedere clienti e appuntamenti.

## Installazione (una volta sola)
1. Supabase → **SQL Editor** → incolla `supabase/setup.sql` → **Run**; poi allo stesso modo `supabase/update-3.sql` (contiene anche l'aggiornamento 2).
2. Supabase → **Authentication → Users → Add user → Create new user**: email e password del barbiere, con *Auto Confirm User* attivo.
3. GitHub → **Settings → Pages** → Source: *Deploy from a branch*, Branch: `main`, cartella `/ (root)` → Save.
4. Apri `https://<utente>.github.io/hairlab/admin.html`, entra, e in Impostazioni → Negozio inserisci numero WhatsApp e indirizzo.
