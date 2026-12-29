# Outline mit Dockge und Nginx Proxy Manager

Ein Outline-Server, eine PostgreSQL-Datenbank und je eine Subdomain pro Workspace. Das Testimage für Linux/amd64 basiert auf Outline 1.14.1 mit Änderungen im Branch [multi-workspace](https://github.com/gschmucker95/outline/tree/multi-workspace). Es gilt die [Business Source License 1.1](../../LICENSE). Im Container liegt sie unter `/opt/outline/LICENSE`.

**Nur für einen frischen Test mit Beispieldaten.** Der Stack ist für zwei Hosts ausgelegt. Auf dem einen laufen Dockge und Outline, auf dem anderen läuft Nginx Proxy Manager (NPM). Alle Workspaces teilen sich Dienste, Administratoren der Infrastruktur und Backups. Keine produktive Datenbank anbinden. Vor dem ersten Aufruf den Zugriff bei NPM auf die eigene IP oder das VPN beschränken. Der erste Besucher kann den ersten Administrator anlegen. Diese Einschränkung für den Test beibehalten.

## 1. Domain und DNS

Ersetze im Folgenden `wiki.example.org` durch eine freie, ausschließlich für diesen Test verwendete Basisdomain. Bei `wiki.example.org` ergeben sich folgende Adressen.

| Zweck | Hostname |
| --- | --- |
| Einrichtung und Auswahl | `app.wiki.example.org` |
| Workspace Alpha | `alpha.wiki.example.org` |
| Workspace Bravo | `bravo.wiki.example.org` |

Lege einen DNS-Eintrag für `*.wiki.example.org` an. Ein A-Record zeigt auf die IPv4-Adresse des NPM. Alternativ ist ein CNAME auf dessen vorhandenen DNS-Namen möglich. Nur bei funktionierender IPv6-Anbindung zusätzlich AAAA verwenden. Im Testnetz reicht internes DNS. Bestehende explizite Einträge haben Vorrang. Die Basisdomain selbst braucht keinen Proxy-Host.

Das Wildcard-Zertifikat `*.wiki.example.org` deckt genau die benötigte Ebene ab. Ein Zertifikat für `*.example.org` reicht hier nicht aus. In NPM unter **SSL Certificates** das Wildcard-Zertifikat importieren oder über Let's Encrypt per DNS-Challenge beziehen. DNS-Zugangsdaten ausschließlich im Zertifikatsdienst hinterlegen. Alternativ für einen Test mit festen Namen die drei Hosts direkt im DNS, im Proxy und im Zertifikat eintragen. Weitere Workspaces benötigen dann jeweils einen neuen Eintrag.

## 2. Docker-Image beziehen

Der Docker-Host muss mit dem von Dockge verwalteten Docker-Daemon übereinstimmen. Das Image wird vor dem Start einmal geladen. Im Stack gibt es keinen Build. Die feste Version lautet `ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.1`.

Bei einem privaten Paket auf GitHub im eigenen Konto ein Personal Access Token (classic) mit `read:packages` erstellen. Als Passwort im interaktiven Login eingeben, weder im Stack noch in der Shell-Historie speichern. Als Benutzer den GitHub-Account mit Leserecht verwenden. Dieses Beispiel verwendet ein temporäres Docker-Profil.

```bash
(
  set -e
  export DOCKER_CONFIG="$(mktemp -d)"
  trap 'rm -f -- "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG"' EXIT
  docker login ghcr.io --username gschmucker95
  docker pull ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.1
)
```

Sofern das Paket öffentlich freigegeben ist, genügt der einzelne `docker pull`-Befehl. Die Compose-Einstellung `pull_policy: missing` verwendet die bereits geladene Version. Bei einem privaten Image den Stack in Dockge regulär starten. Die separate Funktion **Update** kann erneut Zugangsdaten verlangen.

### Alternative ohne Registry-Token

Im zugehörigen [GitHub-Actions-Lauf](https://github.com/gschmucker95/outline/actions/workflows/multi-workspace-test.yml?query=branch%3Amulti-workspace) das Artefakt `outline-mw-amd64` herunterladen. Dafür bei GitHub anmelden. Das Archiv bleibt sieben Tage verfügbar. Das ZIP auf dem Docker-Host in ein eigenes Verzeichnis entpacken und dort ausführen.

```bash
cat image.txt
sha256sum --check SHA256SUMS && docker image load --input outline-mw-amd64.tar.gz
```

## 3. Stack auf dem Docker-Host vorbereiten

Benötigt werden Docker Compose v2, Bash, OpenSSL und curl. Den bei Dockge konfigurierten Stack-Pfad verwenden. In diesem Beispiel lautet er `/opt/stacks`. Ein vorhandenes Stack-Verzeichnis keinesfalls überschreiben. Den folgenden Abschnitt in einer Bash-Shell ausführen. Die Beispieladresse `192.168.10.20` durch die private IPv4-Adresse des Docker-Hosts mit Outline ersetzen. Die Basisdomain ohne `https://`, `app.`, Platzhalter, Port oder Pfad eintragen.

```bash
(
  set -e
  domainName='wiki.example.org'
  bindIp='192.168.10.20'
  bindPort='3010'
  stackDir='/opt/stacks/outline-mw'
  sourceUrl='https://raw.githubusercontent.com/gschmucker95/outline/multi-workspace/multi-workspace/dockge'
  mkdir -m 750 "$stackDir"
  cd "$stackDir"
  curl -fsSL "$sourceUrl/compose.yaml" -o compose.yaml
  curl -fsSL "$sourceUrl/setup.sh" -o setup.sh
  bash setup.sh "$domainName" "$bindIp" "$bindPort"
)
```

Das Skript speichert die Basisdomain, die private IPv4-Adresse, den Zielport und drei zufällige Schlüssel bzw. Kennwörter in der lokalen Datei `.env` mit Modus 0600. Es prüft die Compose-Konfiguration und überschreibt keine bestehende Datei. Die Datei `.env` sicher aufbewahren. Bei einem anderen Benutzer im Dockge-Container die Eigentümerschaft passend setzen.

## 4. Verbindung zwischen den Hosts absichern

| Quelle | Ziel im Beispiel | Freigabe |
| --- | --- | --- |
| Test-PC oder VPN | NPM | HTTPS auf TCP 443 |
| NPM-Host | Docker-Host mit Outline | HTTP auf TCP 3010 |
| Alle anderen Geräte | Docker-Host mit Outline | TCP 3010 sperren |
| Eigener PC | Docker-Host mit Outline | Bestehender SSH-Zugang für das lokale Testpostfach |

**Vor dem Start** die Freigabe in der Netzwerk-Firewall oder einer für veröffentlichte Docker-Ports wirksamen Firewall-Regel auf die IP des NPM-Hosts begrenzen. Die Bindung an die interne IP alleine beschränkt die Quelladressen nicht. Im gleichen LAN greift eine Firewall auf dem Router möglicherweise nicht. Beachte die [Hinweise von Docker zu Firewall-Regeln und UFW](https://docs.docker.com/engine/network/packet-filtering-firewalls/). Outline vertraut hier den vom Proxy gesetzten Headern. Kein Portforwarding aus dem Internet auf den Docker-Host einrichten.

Der Verkehr vom NPM zum Backend läuft über HTTP. Nur in einem geschützten Netz oder VPN einsetzen. Zwischen den Hosts ist kein gemeinsames Docker-Netz notwendig. Redis und PostgreSQL werden nicht veröffentlicht. Der Mailpit-Webzugang bleibt an die Loopback-Adresse des Docker-Hosts gebunden.

## 5. Dockge und Nginx Proxy Manager

In Dockge **Scan Stacks Folder** wählen, **outline-mw** öffnen und den Stack starten. In NPM unter **Hosts → Proxy Hosts** einen Eintrag anlegen.

| Feld | Wert |
| --- | --- |
| Domain Names | `*.wiki.example.org` |
| Scheme | `http` |
| Forward Hostname / IP | `192.168.10.20` (interne IP des Docker-Hosts) |
| Forward Port | `3010` |
| Websockets Support | Ein |
| Cache Assets | Aus |
| Access List | Nur eigene IP oder VPN |
| SSL Certificate | `*.wiki.example.org` |
| Force SSL | Ein |
| HTTP/2 Support | Ein |

NPM beendet TLS auf Port 443 und leitet zur privaten Adresse des Docker-Hosts per HTTP weiter. Hostname und Protokoll müssen beim Backend ankommen. Bei NPM mit den üblichen Proxy-Vorgaben sind keine eigenen `location`-Blöcke erforderlich. Für Anhänge bis 25 MiB kann unter **Advanced** Folgendes gesetzt werden.

```nginx
client_max_body_size 30m;
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
```

Keinen zusätzlichen Proxy-Host für Mailpit und keine Portfreigaben für PostgreSQL oder Redis anlegen.

## 6. Workspaces testen

1. Im Browser `https://app.wiki.example.org` öffnen und Alpha mit einem Testnamen und `admin@example.com` einrichten.
2. Nach dem Wechsel zu Alpha oben links das Kontomenü öffnen und über **Neuer Workspace** den Workspace Bravo erstellen. Im Menü zwischen beiden wechseln.
3. Die Startseite erneut öffnen. Sie zeigt die in diesem Browser gemerkten Workspaces. In einem neuen Browser nur `alpha` oder `bravo` eingeben. Die tatsächlich erzeugte Subdomain kann bei reservierten oder belegten Bezeichnungen vom Namen abweichen.
4. Eine Testsammlung in Alpha anlegen und aus Bravo prüfen, dass sie dort nicht geöffnet werden kann.

Mailpit nimmt standardmäßig alle ausgehenden Nachrichten lokal entgegen. Für die spätere Anmeldung per E-Mail vom eigenen PC aus den SSH-Tunnel zum Docker-Host öffnen und geöffnet lassen.

```bash
ssh -N -L 127.0.0.1:18025:127.0.0.1:18025 benutzer@docker-host
```

Dann im Browser auf dem PC `http://127.0.0.1:18025` öffnen. Den Anmeldelink im gleichen Browser wie die Anmeldeanfrage öffnen. Jeder, der auf das Testpostfach zugreifen kann, kann die Anmeldelinks lesen.

## Betrieb und Fehlersuche

```bash
cd /opt/stacks/outline-mw
docker compose ps
docker compose logs --tail 100 outline-mw
docker compose port outline-mw 3010
```

| Beobachtung | Prüfen |
| --- | --- |
| 502 Bad Gateway | Private IP, Port und Firewall zwischen beiden Hosts prüfen. Scheme im NPM auf `http` setzen und Containerstatus prüfen |
| 421 oder falsche Weiterleitung | Basisdomain in `.env`, unveränderter Host-Header und `X-Forwarded-Proto: https` |
| Zertifikatsfehler | Wildcard passt zur richtigen Ebene, DNS zeigt auf den NPM |
| Keine Mail | Mailpit über den SSH-Tunnel aufrufen, korrekte Workspace-Subdomain und bereits angelegtes Konto prüfen |
| Fehlender Zugriff auf GHCR | Image vorab auf demselben Docker-Daemon laden, Token und Paketberechtigung prüfen |

Zum Beenden in Dockge **Stop** oder im Stack-Verzeichnis `docker compose down` verwenden. Die Daten bleiben in eigenen benannten Volumes. Den Stack-Namen und die Schlüssel beibehalten. Vorhandene Installationen, SSO und Produktivbetrieb sind nicht Gegenstand dieses Tests.

### Optionaler eigener Mailversand

Für einen Test mit echtem SMTP die Werte in der lokalen `.env` anpassen. Mit Port 587 typischerweise `MW_SMTP_SECURE=false`, `MW_SMTP_DISABLE_STARTTLS=false` verwenden. Bei implizitem TLS auf Port 465 gilt `MW_SMTP_SECURE=true`. `MW_SMTP_HOST`, `MW_SMTP_FROM_EMAIL`, `MW_SMTP_USERNAME` und `MW_SMTP_PASSWORD` passend zum Anbieter eintragen. Den Stack neu bereitstellen. Echte Zugangsdaten niemals ins Repository übernehmen. Der ausgelieferte Test nutzt ausschließlich Mailpit.

[NPM-Dokumentation](https://nginxproxymanager.com/advanced-config/) · [Dockge](https://github.com/louislam/dockge) · [GHCR-Zugang](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) · [DNS-Challenge](https://letsencrypt.org/docs/challenge-types/)
