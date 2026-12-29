# Outline mit Dockge und Nginx Proxy Manager

Ein Outline-Server, eine PostgreSQL-Datenbank und je eine Subdomain pro Workspace. Das Testimage für Linux/amd64 basiert auf Outline 1.14.1 mit Änderungen im Branch [multi-workspace](https://github.com/gschmucker95/outline/tree/multi-workspace). Es gilt die [Business Source License 1.1](../../LICENSE). Im Container liegt sie unter `/opt/outline/LICENSE`.

**Testversion für eine getrennte Umgebung mit Beispieldaten oder einer isolierten Datenkopie.** Der Stack ist für zwei Hosts ausgelegt. Auf dem einen laufen Dockge und Outline, auf dem anderen läuft Nginx Proxy Manager (NPM). Alle Workspaces teilen sich Dienste, Administratoren der Infrastruktur und Backups. Keine produktive Datenbank anbinden. Vor dem ersten Aufruf den Zugriff bei NPM auf die eigene IP oder das VPN beschränken. Der erste Besucher kann den ersten Administrator anlegen. Diese Einschränkung für den Test beibehalten.

[Testlauf der Version 1.14.1-mw.3](https://github.com/gschmucker95/outline/actions/runs/52540498213) · [Quellstand des Images](https://github.com/gschmucker95/outline/tree/b6f198d3cb518201307859c804ff5dbef48a5d27)

Geprüfter Registry-Digest für Linux/amd64

```text
ghcr.io/gschmucker95/outline-multi-workspace@sha256:db186c93d6b1905b6677293e5d3b5f93b547b2d0efb5a3dbdddb8ae93c4788f9
```

Der automatisierte Test richtet mit demselben Image zunächst eine einzelne Instanz mit deaktiviertem Multi-Workspace-Modus ein. Er prüft die anschließende Umstellung mit PostgreSQL, E-Mail-Anmeldung, einem veröffentlichten Dokument, weiteren Arbeitsbereichen und Neustarts. Er testet auch Subdomainwechsel mit Sitzungsübernahme, alte Lesezeichen, das Speichern der Einladungspflicht und der Erstellungsrechte und die bestätigte Löschung eines isolierten Testarbeitsbereichs. Datenbanken älterer Versionen und externe Anmeldeanbieter sind separat zu prüfen.

## Upgrade von mw.1 oder mw.2 und Verwaltung in mw.3

**Bei einer laufenden Multi-Workspace-Installation** zunächst Datenbank, Anhänge, Schlüssel und Konfiguration sichern. Im bestehenden Dockge-Stack nur das Image auf `ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.3` umstellen und die folgenden Optionen prüfen. Die bestehende URL, den Port, das Proxy-Ziel und die Volumes beibehalten. Das Setup-Skript ist ausschließlich für Neuinstallationen vorgesehen. Eine bereits verifizierte Migration bleibt mit `MIGRATE_EXISTING_WORKSPACE=false` abgeschlossen.

```dotenv
ENABLE_WORKSPACE_DELETION=false
PROTECT_DEFAULT_WORKSPACE=true
```

Der aktualisierte [Dockge-Stack](compose.yaml) übergibt beide Werte an den Container. Im älteren Stack mit einzeln definierten Umgebungsvariablen unter `environment` ergänzen, sofern der Dienst seine Werte nicht bereits über `env_file` erhält.

```yaml
      ENABLE_WORKSPACE_DELETION: "${ENABLE_WORKSPACE_DELETION:-false}"
      PROTECT_DEFAULT_WORKSPACE: "${PROTECT_DEFAULT_WORKSPACE:-true}"
```

Nach dem Laden des Images den Outline-Container in Dockge neu erstellen. Änderungen an der Umgebung erfordern ebenfalls eine Neuerstellung. Eine einmalige Kennzeichnung schützt die ursprüngliche Installation. Bei migrierten Daten gilt die vorhandene Migrationsmarkierung. Bei einem älteren Multi-Workspace-Bestand ohne Markierung wird beim regulären Start der älteste aktive Arbeitsbereich gekennzeichnet. Bei Neuinstallationen gilt der zuerst eingerichtete Arbeitsbereich als Hauptarbeitsbereich.

| Funktion | Bedienung und Grenzen |
| --- | --- |
| Subdomain ändern | Als Admin im betreffenden Arbeitsbereich unter **Einstellungen → Arbeitsbereich → Allgemein** die Subdomain eintragen und speichern. 2 bis 32 Kleinbuchstaben, Ziffern und innere Bindestriche sind erlaubt. Vorher DNS, NPM und Zertifikat prüfen. Belegte Adressen, reservierte Namen und gespeicherte frühere Adressen sind gesperrt. Der Browser wechselt zur neuen Adresse. Bestehende Seitenlinks werden weitergeleitet, solange auch die alte Adresse über DNS und NPM erreichbar bleibt. Integrationen und API-Adressen separat aktualisieren. |
| Arbeitsbereiche erstellen | Unter **Einstellungen → Arbeitsbereich → Sicherheit** kann ein Admin unter **Arbeitsbereich erstellen** auch Editoren die Erstellung neuer Arbeitsbereiche erlauben. Die bisherige Beschränkung auf Admins bleibt nach dem Upgrade erhalten, bis sie ausdrücklich geändert wird. Ersteller werden im neuen Arbeitsbereich Admin. Betrachter und Gäste erhalten dieses Recht nicht. |
| Einladung vor SSO-Anmeldung | In **Sicherheit** die Option **Einladungen erforderlich** aktivieren. Vor der ersten Kontoerstellung über SSO muss eine Einladung vorliegen. Bereits vorhandene Konten bleiben bestehen. Beim Erstellen neuer Arbeitsbereiche bleiben deaktivierte Anmeldeanbieter deaktiviert. |
| API-Schlüssel | Unter **Einstellungen → Entwickler → API Schlüssel** sehen Admins die Schlüsselübersicht ihres Arbeitsbereichs und können Schlüssel widerrufen. Bestehende geheime Schlüsselwerte bleiben verborgen. |
| Anmeldung | Der Zurück-Link einer Workspace-Anmeldeseite führt zur eigenen Installation. Bei OAuth-Anfragen kann der Arbeitsbereich ausgewählt werden. Die Auswahl im Browser zeigt gemerkte Arbeitsbereiche und ist kein globales Admin-Verzeichnis. |

### Einen Testarbeitsbereich löschen

1. Im Stack `ENABLE_WORKSPACE_DELETION=true` aktivieren und den Outline-Container neu erstellen. `PROTECT_DEFAULT_WORKSPACE=true` beibehalten. Der Löschvorgang erfordert eine angemeldete Admin-Sitzung und funktionierende E-Mail-Zustellung. Für den Teststack landen Bestätigungscodes in Mailpit.
2. Auf der Subdomain des zu löschenden Arbeitsbereichs unter **Einstellungen → Arbeitsbereich → Allgemein** unten im Abschnitt **Achtung** auf **Workspace löschen** und dann auf **Weiter** klicken. Name und Adresse auch in der Bestätigungsmail prüfen.
3. Den achtstelligen Code innerhalb von zehn Minuten eingeben. Nur der zuletzt angeforderte Code für dieses Konto und diesen Arbeitsbereich ist gültig. Die Sitzung für den gelöschten Arbeitsbereich endet. Der Arbeitsbereich ist sofort nicht mehr zugänglich. Nach mehr als 30 Tagen plant der [Hintergrunddienst](../../server/queues/tasks/CleanupDeletedTeamsTask.ts) die endgültige Löschung ein. Es gibt hier keine Wiederherstellungsschaltfläche. Getrennte Sicherungen bleiben erforderlich.
4. Zum Abschalten die Option wieder auf `false` setzen und den Container neu erstellen.

Der letzte aktive Arbeitsbereich bleibt immer vor Löschung geschützt. `PROTECT_DEFAULT_WORKSPACE=true` blockiert zusätzlich das Umbenennen der Subdomain und das Löschen des Hauptarbeitsbereichs. Während `MIGRATE_EXISTING_WORKSPACE=true` gelten beide Sperren für den Hauptarbeitsbereich unabhängig von der Schutzoption.

Diese Änderungen betreffen den selbst gehosteten Mehrfachbetrieb. Sie ändern weder Abrechnung noch Lizenzprüfungen, Audit-Protokoll, Gruppensynchronisation oder tarifabhängige Sitzungs- und Freigabeoptionen. Die Arbeitsbereiche teilen weiterhin Datenbank, Speicher und Administration der Infrastruktur. Ein echter SSO-Anbieter und die eigene Produktionsumgebung sind nicht Teil des automatisierten Tests.

## Bestehende Einzelinstanz umstellen

**Dies ist eine einmalige Datenbankänderung.** Zuerst eine getrennte, wiederherstellbare Kopie testen. Für eine Neuinstallation die Migration deaktiviert lassen und mit Abschnitt 1 fortfahren.

### Vor dem ersten Start

1. Die bisherige Outline-Version und den tatsächlich verwendeten internen Port feststellen. Der Fork basiert auf Outline 1.14.1. Eine neuere Installation nicht auf diese Version zurückstufen. Bei älteren Versionen die regulären Outline-Updates zuerst separat auf einer Kopie testen.
2. PostgreSQL, lokale Anhänge bzw. Objektspeicher, die bisherige Compose-Konfiguration und die ursprünglichen Schlüssel sichern. Die Wiederherstellung prüfen. Die Testkopie braucht getrennte Volumes, eine eigene Datenbank, ein eigenes Redis und isolierten Mailversand. Keine Testinstanz mit Zugriff auf produktive Speicherdaten starten.
3. Für die spätere Umstellung alle bisherigen Outline-Dienste einschließlich Worker anhalten. Die Zuordnung zum bisherigen Datenbestand und die Werte für `SECRET_KEY`, `UTILS_SECRET`, Authentifizierung und Speicher beibehalten. **Kein `setup.sh` oder `check.sh --init` für die Übernahme ausführen.** Das unten beschriebene Beispielprojekt ist für eine leere Datenbank vorgesehen.
4. In diesem Beispiel bleibt `wiki.example.org` der Einstieg. Im DNS, in Nginx Proxy Manager und im TLS-Zertifikat **beide** Namen einrichten, also `wiki.example.org` und `*.wiki.example.org`. Ein Wildcard-Zertifikat allein deckt den ursprünglichen Einstieg nicht ab. Beide Namen leiten auf dasselbe Backend. Den vorhandenen Host-Header und das externe Protokoll durchreichen. WebSockets einschalten. HTTP zum internen Port nur vom vertrauenswürdigen Proxy aus erlauben.

### Konfiguration im bestehenden Dockge-Stack

Im bisherigen Outline-Dienst das Image auf `ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.3` ändern. Die folgenden Werte in der vom Dienst geladenen Umgebungsdatei setzen. `wiki.example.org` steht für die bisherige eigene Domain. Die private IP des Backends gehört ausschließlich in die Netzwerkkonfiguration.

```dotenv
URL=https://wiki.example.org
ENABLE_MULTI_WORKSPACE=true
MIGRATE_EXISTING_WORKSPACE=true
DEFAULT_WORKSPACE_SUBDOMAIN=app
```

Der Dienst benötigt die vier tatsächlichen Umgebungsvariablen im Container. Eine lokale Compose-Datei `.env` allein dient der Variablenersetzung. Bei einem vorhandenen `env_file: ./.env` prüfen, ob der Abschnitt `environment` einzelne Werte überschreibt. Alternativ die folgenden Zeilen in den bestehenden `environment`-Abschnitt übernehmen. Alle anderen Einträge beibehalten.

```yaml
      URL: "${URL:?URL fehlt}"
      ENABLE_MULTI_WORKSPACE: "${ENABLE_MULTI_WORKSPACE:-false}"
      MIGRATE_EXISTING_WORKSPACE: "${MIGRATE_EXISTING_WORKSPACE:-false}"
      DEFAULT_WORKSPACE_SUBDOMAIN: "${DEFAULT_WORKSPACE_SUBDOMAIN:-}"
```

**Port beachten.** Das Testimage verwendet standardmäßig den internen Port 3010. Bei einem bisherigen Mapping wie `3010:3000` den internen Port durch `PORT=3000` im Container beibehalten. Die bestehende Freigabe und das Ziel in NPM können dann unverändert bleiben. Den Dienst in Dockge mit der geänderten Konfiguration neu erstellen.

### Ablauf und Funktionstest

| Einstellung | Verhalten |
| --- | --- |
| `ENABLE_MULTI_WORKSPACE=true` | Aktiviert die Zuordnung zu Workspaces anhand des Hostnamens. Nach der Migration aktiviert lassen. |
| `MIGRATE_EXISTING_WORKSPACE=true` | Versucht beim Start die einmalige Umstellung. Standardmäßig aus. |
| `DEFAULT_WORKSPACE_SUBDOMAIN=app` | Verschiebt den bisherigen Workspace auf `app.wiki.example.org`. Zulässig sind 2 bis 32 Kleinbuchstaben, Ziffern und innere Bindestriche. Keine vollständige Domain. |

Bei einer URL ohne führendes `app.` ist die vollständige Domain der zentrale Einstieg. Das bisherige Format `URL=https://app.wiki.example.org` bleibt unterstützt. In diesem älteren Format ist `app` bereits durch den Einstieg belegt. Für die Migration dann einen anderen Namen wie `intern` wählen.

Die Umstellung findet nach den regulären Outline-Datenbankmigrationen statt. Sie ändert die Subdomain des vorhandenen Workspace, auch wenn dieser bereits eine automatisch erzeugte Subdomain hat. Team-ID, Dokumente, Benutzer, Sammlungen und Speicherorte werden nicht neu angelegt. Subdomain und Migrationsmarkierung werden in derselben PostgreSQL-Transaktion gespeichert. Bei fehlendem oder uneindeutigem Workspace, einer bestehenden individuellen Workspace-Domain, einer Sperrung oder einem Adresskonflikt bricht der Vorgang ab. Der Webserver startet in diesem Fall nicht. Eine Ablehnung dieser Umstellung macht vorherige reguläre Outline-Schemaänderungen nicht rückgängig.

1. Im Protokoll nach `Workspace migration completed` suchen. Bei einer Wiederholung mit unverändertem Ziel lautet die Meldung `Workspace migration already completed`. Eine Änderung der Zieladresse löst keine weitere automatische Umbenennung aus.
2. Die bestehende Administration direkt unter `https://app.wiki.example.org` anmelden. Am zentralen Einstieg `https://wiki.example.org` kann im Eingabefeld `app` gewählt werden. Die frühere Browser-Sitzung wird nicht übertragen.
3. Bestehende Dokumente, Sammlungen, Anhänge und Berechtigungen prüfen. Alte Links unter `/doc/` und `/collection/` werden vom Einstieg an den markierten Workspace umgeleitet. Die Weiterleitung erhält Pfad und Query. Bei API-Clients die neue Workspace-URL eintragen. Anmeldeanbieter, Callback-Adressen, Freigabelinks und Integrationen vor einer produktiven Nutzung gesondert testen.
4. Nach erfolgreicher Kontrolle **nur `MIGRATE_EXISTING_WORKSPACE=false` setzen** und den Container neu erstellen. Die URL, den Subdomain-Wert und `ENABLE_MULTI_WORKSPACE=true` beibehalten. Danach einen zweiten Workspace über das Administratormenü anlegen und die Trennung prüfen.

Für einen Rückweg alle neuen Dienste anhalten und den gesicherten Stand aus Datenbank, Speicher, Umgebungsdatei und bisherigem Image gemeinsam wiederherstellen. Das Deaktivieren des Migrationsschalters setzt die Datenbank nicht zurück. Spätere Änderungen müssen bei einer Wiederherstellung separat berücksichtigt werden.

[Outline-Verwaltungsfunktionen](https://docs.getoutline.com/s/guide/doc/governance-8Lapyz6zDq) · [Outline Docker und Datenbankmigrationen](https://docs.getoutline.com/s/hosting/doc/docker-7pfeLP5a8t) · [Umgebungsvariablen in Compose](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/)

## Neuinstallation mit einer leeren Datenbank

### 1. Domain und DNS

Ersetze im Folgenden `wiki.example.org` durch eine freie, ausschließlich für diesen Test verwendete Basisdomain. Bei `wiki.example.org` ergeben sich folgende Adressen.

| Zweck | Hostname |
| --- | --- |
| Einrichtung und Auswahl | `app.wiki.example.org` |
| Workspace Alpha | `alpha.wiki.example.org` |
| Workspace Bravo | `bravo.wiki.example.org` |

Lege einen DNS-Eintrag für `*.wiki.example.org` an. Ein A-Record zeigt auf die IPv4-Adresse des NPM. Alternativ ist ein CNAME auf dessen vorhandenen DNS-Namen möglich. Nur bei funktionierender IPv6-Anbindung zusätzlich AAAA verwenden. Im Testnetz reicht internes DNS. Bestehende explizite Einträge haben Vorrang. Die Basisdomain selbst braucht keinen Proxy-Host.

Das Wildcard-Zertifikat `*.wiki.example.org` deckt genau die benötigte Ebene ab. Ein Zertifikat für `*.example.org` reicht hier nicht aus. In NPM unter **SSL Certificates** das Wildcard-Zertifikat importieren oder über Let's Encrypt per DNS-Challenge beziehen. DNS-Zugangsdaten ausschließlich im Zertifikatsdienst hinterlegen. Alternativ für einen Test mit festen Namen die drei Hosts direkt im DNS, im Proxy und im Zertifikat eintragen. Weitere Workspaces benötigen dann jeweils einen neuen Eintrag.

### 2. Docker-Image beziehen

Der Docker-Host muss mit dem von Dockge verwalteten Docker-Daemon übereinstimmen. Das Image wird vor dem Start einmal geladen. Im Stack gibt es keinen Build. Die feste Version lautet `ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.3`.

Beim Test ließ sich dieses Image auf einem weiteren Runner ohne Anmeldung herunterladen. Auf dem Docker-Host genügt der folgende Befehl.

```bash
docker pull ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.3
```

Bei einem privaten Paket auf GitHub im eigenen Konto ein Personal Access Token (classic) mit `read:packages` erstellen. Als Passwort im interaktiven Login eingeben, weder im Stack noch in der Shell-Historie speichern. Als Benutzer den GitHub-Account mit Leserecht verwenden. Dieses Beispiel verwendet ein temporäres Docker-Profil.

```bash
(
  set -e
  export DOCKER_CONFIG="$(mktemp -d)"
  trap 'rm -f -- "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG"' EXIT
  docker login ghcr.io --username gschmucker95
  docker pull ghcr.io/gschmucker95/outline-multi-workspace:1.14.1-mw.3
)
```

Die Compose-Einstellung `pull_policy: missing` verwendet die bereits geladene Version. Bei einem privaten Image den Stack in Dockge regulär starten. Die separate Funktion **Update** kann erneut Zugangsdaten verlangen.

### Alternative ohne Registry-Token

Im zugehörigen [GitHub-Actions-Lauf](https://github.com/gschmucker95/outline/actions/workflows/multi-workspace-test.yml?query=branch%3Amulti-workspace) das Artefakt `outline-mw-amd64` herunterladen. Dafür bei GitHub anmelden. Das Archiv bleibt sieben Tage verfügbar. Das ZIP auf dem Docker-Host in ein eigenes Verzeichnis entpacken und dort ausführen.

```bash
cat image.txt
sha256sum --check SHA256SUMS && docker image load --input outline-mw-amd64.tar.gz
```

### 3. Stack auf dem Docker-Host vorbereiten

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

### 4. Verbindung zwischen den Hosts absichern

| Quelle | Ziel im Beispiel | Freigabe |
| --- | --- | --- |
| Test-PC oder VPN | NPM | HTTPS auf TCP 443 |
| NPM-Host | Docker-Host mit Outline | HTTP auf TCP 3010 |
| Alle anderen Geräte | Docker-Host mit Outline | TCP 3010 sperren |
| Eigener PC | Docker-Host mit Outline | Bestehender SSH-Zugang für das lokale Testpostfach |

**Vor dem Start** die Freigabe in der Netzwerk-Firewall oder einer für veröffentlichte Docker-Ports wirksamen Firewall-Regel auf die IP des NPM-Hosts begrenzen. Die Bindung an die interne IP alleine beschränkt die Quelladressen nicht. Im gleichen LAN greift eine Firewall auf dem Router möglicherweise nicht. Beachte die [Hinweise von Docker zu Firewall-Regeln und UFW](https://docs.docker.com/engine/network/packet-filtering-firewalls/). Outline vertraut hier den vom Proxy gesetzten Headern. Kein Portforwarding aus dem Internet auf den Docker-Host einrichten.

Der Verkehr vom NPM zum Backend läuft über HTTP. Nur in einem geschützten Netz oder VPN einsetzen. Zwischen den Hosts ist kein gemeinsames Docker-Netz notwendig. Redis und PostgreSQL werden nicht veröffentlicht. Der Mailpit-Webzugang bleibt an die Loopback-Adresse des Docker-Hosts gebunden.

### 5. Dockge und Nginx Proxy Manager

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

### 6. Workspaces testen

1. Im Browser `https://app.wiki.example.org` öffnen und Alpha mit einem Testnamen und `admin@example.com` einrichten.
2. Nach dem Wechsel zu Alpha oben links das Kontomenü öffnen und über **Neuer Arbeitsbereich** den Workspace Bravo erstellen. Im Menü zwischen beiden wechseln.
3. Die Startseite erneut öffnen. Sie zeigt die in diesem Browser gemerkten Workspaces. In einem neuen Browser nur `alpha` oder `bravo` eingeben. Die tatsächlich erzeugte Subdomain kann bei reservierten oder belegten Bezeichnungen vom Namen abweichen.
4. Eine Testsammlung in Alpha anlegen und aus Bravo prüfen, dass sie dort nicht geöffnet werden kann.

Mailpit nimmt standardmäßig alle ausgehenden Nachrichten lokal entgegen. Für die spätere Anmeldung per E-Mail vom eigenen PC aus den SSH-Tunnel zum Docker-Host öffnen und geöffnet lassen.

```bash
ssh -N -L 127.0.0.1:18025:127.0.0.1:18025 benutzer@docker-host
```

Dann im Browser auf dem PC `http://127.0.0.1:18025` öffnen. Den Anmeldelink im gleichen Browser wie die Anmeldeanfrage öffnen. Jeder, der auf das Testpostfach zugreifen kann, kann Anmeldelinks und Löschcodes lesen.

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

Zum Beenden in Dockge **Stop** oder im Stack-Verzeichnis `docker compose down` verwenden. Die Daten bleiben in eigenen benannten Volumes. Den Stack-Namen und die Schlüssel beibehalten. Für bestehende Installationen gilt der Abschnitt zur Umstellung oben. Externes SSO und Produktivbetrieb sind nicht validiert.

### Optionaler eigener Mailversand

Für einen Test mit echtem SMTP die Werte in der lokalen `.env` anpassen. Mit Port 587 typischerweise `MW_SMTP_SECURE=false`, `MW_SMTP_DISABLE_STARTTLS=false` verwenden. Bei implizitem TLS auf Port 465 gilt `MW_SMTP_SECURE=true`. `MW_SMTP_HOST`, `MW_SMTP_FROM_EMAIL`, `MW_SMTP_USERNAME` und `MW_SMTP_PASSWORD` passend zum Anbieter eintragen. Den Stack neu bereitstellen. Echte Zugangsdaten niemals ins Repository übernehmen. Der ausgelieferte Test nutzt ausschließlich Mailpit.

[NPM-Dokumentation](https://nginxproxymanager.com/advanced-config/) · [Dockge](https://github.com/louislam/dockge) · [GHCR-Zugang](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) · [DNS-Challenge](https://letsencrypt.org/docs/challenge-types/)
