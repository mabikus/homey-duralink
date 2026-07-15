# DuraLink Poolbeleuchtung für Homey

Homey-App (SDK v3) zur Steuerung der **Spectravision PLP-REM** Poollicht-Steuerung
(vermarktet u. a. als **DuraLink PLP-REM-350**) über deren RS-485-Schnittstelle,
angebunden per transparentem **RS-485-zu-TCP-Gateway** (z. B. Waveshare RS485 TO ETH,
Elfin EW11, USR-TCP232).

Die vollständige Bedienungsanleitung inkl. aller Steuercodes liegt im Repo:
[`docs/PLP-REM_Bedienungsanleitung.pdf`](docs/PLP-REM_Bedienungsanleitung.pdf)
(RS485-Befehlssatz auf Seite 16).

*(English summary at the bottom.)*

---

## Funktionen

**Gerätekacheln (Capabilities):**

| Capability | RS485-Befehl | Beschreibung |
|---|---|---|
| Ein/Aus | `PL1` / `PL0` | Alle Lampen ein-/ausschalten |
| Dimmen | `PD000`…`PD100` | Helligkeit in % (nur PLC-Modus) |
| Farbe (Hue/Sättigung) | `PCrrrgggbbb` | Farbwahl über das Homey-Farbrad |

**Flow-Aktionskarten:**

| Karte | RS485-Befehl | Beschreibung |
|---|---|---|
| Farbprogramm einstellen | `PS01`…`PS14` | Direkt zu Programm 1–14 springen |
| Nächstes Farbprogramm | `PsU` | Programm vorwärts |
| Vorheriges Farbprogramm | `PsD` | Programm rückwärts |
| Exakte RGB-Farbe | `PCrrrgggbbb` | RGB-Werte 0–255 |
| Weißprogramm einstellen | `PW1`–`PW3` | Weiß 1–3 (= Programme 12–14) |
| Weiß-Farbtemperatur | `PTxyz` | 2000–6500 K in 500-K-Schritten (z. B. `PT035` = 3500 K) |
| Lampensynchronisierung | `PsS` | Auto-Sync: 30 s aus, 3× blinken, danach Programm 1 (blau) |
| Relais A steuern | `PRA1`/`PRA0`/`PRAP` | Hilfsausgang A: Ein / Aus / Impuls |
| Relais B steuern | `PRB1`/`PRB0`/`PRBP` | Hilfsausgang B: Ein / Aus / Impuls |
| Lampen-Hauptrelais | `PRM1`/`PRM0` | „12VAC ZU LAMPEN“-Relais |
| RS485-Rohbefehl senden | beliebig | Für alle weiteren Befehle aus dem Handbuch |

## Vollständiger RS485-Befehlssatz (Handbuch Seite 16)

| Funktion | Befehl | Bemerkung / Beispiel |
|---|---|---|
| Lampen AUS | `PL0` | Alle Lampen aus |
| Lampen EIN | `PL1` | Alle Lampen ein |
| Programm vor | `PsU` | Zum nächsten Programm |
| Programm zurück | `PsD` | Zum vorherigen Programm |
| Programm setzen | `PSxx` | xx = 01–14, z. B. `PS06` = Programm 6 |
| Auto-Sync | `PsS` | Startet die Synchronisierungsprozedur |
| Weiß 1 / 2 / 3 | `PW1` / `PW2` / `PW3` | = Programme 12 / 13 / 14 |
| RGB setzen | `PCrrrgggbbb` | Dezimal mit führenden Nullen, z. B. `PC255128064`; `PC000000000` = alle Farben aus |
| Dimmwert setzen | `PDxxx` | Ausgangsleistung in % (000–100), z. B. `PD075` = 75 % |
| DMX-Startadresse | `PAxxxE` | z. B. `PA035E` = Startadresse 35 (R=35, G=36, B=37) |
| Farbe in Prozent | `Pp…e` | RGB als ASCII-Prozentwerte, `e` = Endezeichen, z. B. `Pp25050100e` = R 25 %, G 50 %, B 100 % |
| Farbe dezimal (variabel) | `Pc…e` | RGB als ASCII 0–255, `e` = Endezeichen, z. B. `Pc64128255e` |
| Relais A | `PRAx` | x = 1 (Ein), 0 (Aus), P (Impuls) – überschreibt DIP-Schalter |
| Relais B | `PRBx` | x = 1 (Ein), 0 (Aus), P (Impuls) – überschreibt DIP-Schalter |
| Ein/Aus-Relais | `PRMx` | x = 1 (Ein), 0 (Aus) – „12VAC ZU LAMPEN“-Relais |
| Farbtemperatur | `PTxyz` | Kelvin/100 als 3 Ziffern, z. B. `PT035` = 3500 K (500-K-Schritte, nur PLC-Modus) |

Hinweis: Im **Zweipunktmodus** (DIP 1 EIN) ist nur ein Teil der Befehle verfügbar
(Ein/Aus, Programme, Relais). Dimmen, RGB und Farbtemperatur erfordern den
**PLC-Modus** (DIP 1 AUS) und kompatible Lampen (z. B. Adagio Pro).

## Hardware-Einrichtung

1. **PLC-Modus aktivieren:** DIP-Schalter 1 auf AUS stellen
   (vorher die Stromversorgung des PLP-REM trennen!).
2. Das RS-485-Gateway an die Klemmen **RS485 + / −** des PLP-REM anschließen
   (Polung beachten).
3. Serielle Einstellungen am Gateway: **9600 Baud, 8 Datenbits, keine Parität,
   1 Stoppbit** (9600 8N1, laut Handbuch Seite 14).
4. Gateway als **transparenten TCP-Server** konfigurieren und ihm eine feste IP
   (oder DHCP-Reservierung) geben.
5. In den Geräteeinstellungen der App IP-Adresse und TCP-Port des Gateways
   eintragen (Standard in der App: Port 8899).

Bei mehreren PLP-REM-Einheiten: RS485-Quelle an die erste Einheit anschließen und
die Einheiten untereinander über den **CAN-Bus** verketten (Handbuch Seite 15).

## Installation der App (Entwicklung)

```bash
npm install --global homey   # Homey CLI
npm install
homey login
homey app validate
homey app run                # oder: homey app install
```

Danach in Homey das Gerät „DuraLink PLP-REM-350“ hinzufügen und in den
Geräteeinstellungen IP und Port des Gateways eintragen.

## Erster Test

Über die Gerätekachel ein-/ausschalten. Wenn nichts reagiert:

1. Verkabelung/Polung von RS485 + und − prüfen (LED „RS485 Signal“ auf der
   Platine muss bei Empfang reagieren).
2. Serielle Parameter des Gateways prüfen (9600 8N1).
3. Den **Befehlsabschluss** in den Geräteeinstellungen durchprobieren:
   Keiner → CR → LF → CR+LF.
4. Zum Testen ohne Homey: `echo -n "PL1" | nc <gateway-ip> <port>`

## Bekannte Einschränkungen

- Der PLP-REM bietet **keine Statusabfrage** über RS485. Der in Homey angezeigte
  Zustand ist daher „optimistisch“: Er entspricht dem zuletzt gesendeten Befehl.
  Änderungen über die Funk-Fernbedienung werden in Homey nicht sichtbar.
- Dimmen, RGB und Farbtemperatur funktionieren nur im PLC-Modus mit
  kompatiblen Lampen.

## Sicherheit

Arbeiten am PLP-REM nur bei getrennter Stromversorgung. Die 230-V-Seite
(Transformator-Primärkreis) gehört in die Hände einer Elektrofachkraft.
DIP-Schalter nur im stromlosen Zustand umstellen.

---

## English summary

Homey SDK v3 app for the **Spectravision PLP-REM** pool light controller
(sold as **DuraLink PLP-REM-350**), controlled via its RS-485 port through a
transparent RS-485-to-TCP gateway (9600 baud, 8N1). Supports on/off, dimming,
RGB color, the 14 color programs, 3 white programs, white color temperature,
the auto-sync procedure, auxiliary relays A/B, the main lamp relay, and a raw
command flow card. The full manual, including the RS485 command set (page 16),
is included at `docs/PLP-REM_Bedienungsanleitung.pdf`. The controller offers no
status feedback, so device state in Homey is optimistic. Dimming/RGB/color
temperature require PLC mode (DIP switch 1 OFF) and compatible lamps.
