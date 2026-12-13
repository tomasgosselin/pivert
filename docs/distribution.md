# Installation et distribution

## Installation rapide

Télécharge le fichier de ta plateforme depuis [la dernière version stable](https://github.com/tomasgosselin/pivert/releases/latest). Vérifie les empreintes avec `sha256sum -c SHA256SUMS` ou `Get-FileHash` sous Windows. Pour vérifier l’attestation GitHub, utilise `gh attestation verify FICHIER --repo tomasgosselin/pivert`.

Les compilations de test se trouvent dans **Actions → PiVErt** sur GitHub. Elles nécessitent une session GitHub et expirent. Le menu **Mises à jour** ignore ces compilations et les préversions.

| Cible | Démarrage |
| --- | --- |
| Démo autonome | Ouvre `PiVErt.html`. La démo fonctionne avec les données fictives ou tes imports, sans serveur. |
| Windows x64 | Extrais l’artefact **PiVErt-Windows-x64** si tu viens d’Actions. Lance `PiVErt-Windows-x64.msi` puis ouvre **Démarrer → PiVErt**. |
| Windows x64 portable | Ouvre `PiVErt-Windows-x64.exe`. Dans l’archive ZIP, utilise `PiVErt.exe` pour Desktop ou `Start.cmd` pour le navigateur. |
| Linux x64 | Extrais le fichier tar.gz, puis exécute `./PiVErt/Start.command`. |
| macOS Apple Silicon | Extrais le tar.gz, puis ouvre `PiVErt/Start.command` dans le terminal. |
| Docker Compose | Suis [le guide du serveur](serveur.md). |

Les portables contiennent Node.js et les dépendances de production. Le navigateur doit être présent sur le poste. Linux et macOS affichent l’adresse à ouvrir. Le serveur local écoute en boucle locale. Si ton système refuse une application non signée par son éditeur, utilise les sources dans un environnement de confiance. L’attestation GitHub vérifie la provenance de l’archive et ne remplace pas la notarisation macOS.

## PiVErt Desktop

Le fichier Windows x64 inclut le serveur et l’interface. Il utilise .NET Framework 4.8 et le [runtime WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). PiVErt démarre un serveur personnel local sur le port 4312 ou sur un port libre. Il garde le lien de lancement dans la fenêtre. La fermeture de la fenêtre arrête son serveur. Un seul PiVErt Desktop est ouvert à la fois par compte dans la session Windows.

1. Avant de quitter l’ancienne version, vérifie si **Aperçu du relevé** s’affiche. Pour reprendre ces données, choisis **Actualiser la carte active** après vérification de l’hôte et clique sur **Enregistrer**.
2. Ferme l’ancien serveur et sauvegarde ton dossier de données. Le chemin par défaut est `%USERPROFILE%\.pivert`. Si tu utilises `PIVERT_DATA_DIR`, garde le même chemin absolu. Les projets et révisions restent dans `projects.sqlite`. Les profils et le coffre chiffré restent dans `ssh.sqlite`. Les fichiers de configuration de ce répertoire restent en place. Pour l’ancien connecteur par fichier, place ton `host.local.json` dans le dossier de données de Desktop.
3. Avec le même compte Windows, double-clique sur le MSI. Lis la licence et accepte-la si tu es d’accord. Clique sur **Installer**, puis ouvre **Démarrer → PiVErt**. Windows installe le lanceur dans `%LOCALAPPDATA%\PiVErt\PiVErt.exe` pour ce compte.
4. À la première ouverture, sélectionne ta carte dans **Mon parc → Inventaires**. Desktop utilise son propre stockage d’interface pour la langue, le thème et le dernier projet. Une carte non enregistrée dans le navigateur ne peut pas être transférée automatiquement. Les projets du fichier HTML autonome nécessitent un export puis un import.
5. Pour les mises à jour, utilise **Administration → Mises à jour**. La vérification contacte GitHub à ta demande. PiVErt indique le lien du MSI de la dernière version stable, ou celui de l’exécutable portable si seul celui-ci est disponible, avec son empreinte lorsqu’elle est fournie. Enregistre ton travail, ferme l’application, sauvegarde tes données et lance le nouveau MSI. Pour conserver une installation portable, remplace son exécutable depuis la page des versions.

Pour désinstaller la version MSI, ouvre **Paramètres Windows → Applications → Applications installées → PiVErt Desktop → Désinstaller**. Windows retire le lanceur et le raccourci. Les projets, les profils, le coffre, le cache des versions et le profil WebView2 sont conservés.

L’application décompresse chaque version une seule fois sous `%LOCALAPPDATA%\PiVErt\versions`. Le profil d’interface WebView2 est conservé séparément sous `%LOCALAPPDATA%\PiVErt\WebView2`. Le serveur local ne reçoit aucune instruction de mise à jour automatique. Le MSI et les exécutables compilés localement ne sont pas signés par un éditeur.

## Administrer un nœud

Depuis **Vue d’ensemble → Connexion SSH**, renseigne le nœud et [vérifie son empreinte](../README.md#inventaire-ssh-facultatif). Sélectionne une identité de l’agent SSH du poste ou du coffre, coche **Mémoriser ce profil pour gérer le nœud** et clique sur **Connecter le nœud**. Un accès limité à la collecte ne permet pas de lancer les commandes d’administration. Utilise un compte autorisé à exécuter `pvesh`, `pct` et `qm` sur ce nœud. Les commandes personnelles par SSH concernent un hôte indépendant à la fois.

Pour reprendre après une fermeture, choisis ton profil dans **Vue d’ensemble** et clique sur **Connecter et gérer**. Le coffre peut demander sa phrase secrète. Si tu as ouvert une carte d’un autre hôte, utilise **Autre connexion** pour choisir où ouvrir le nouvel inventaire. Une carte restaurée ou importée ne détient aucun accès à la machine.

Dans **Instances**, clique sur **Gérer**. Tu peux aussi partir du nom sur la carte ou de la recherche. Vérifie le nœud, le VMID et le nom de la cible à la confirmation.

- **Résumé** donne accès aux commandes de démarrage, d’arrêt propre et de redémarrage, à la console et aux outils du CT. L’icône d’actualisation relit l’état.
- **Ressources** permet de régler les cœurs, la RAM et le démarrage automatique, ainsi que le swap d’un CT ou l’agent invité d’une VM. Certains changements nécessitent un arrêt complet puis un démarrage.
- **Réseau** permet d’ajouter ou de modifier une interface, de choisir une zone, un bridge, un VLAN et le filtrage Proxmox. Pour un CT, on peut aussi régler l’IPv4 et la passerelle. Depuis un écart dans **Exploration**, clique sur **Vérifier et appliquer**, puis **Utiliser la cible**. Vérifie le port avant de confirmer le changement. Un déplacement sur le dessin seul reste local. Un changement de réseau peut interrompre les connexions.
- **Snapshots et clone** liste les instantanés, en crée un ou fait un clone complet vers un VMID libre. Vérifie les capacités du stockage et les adresses du clone avant de le démarrer.
- **Proxmox VE** ouvre l’administration officielle sur le nœud ou l’instance pour les autres opérations. Desktop utilise une fenêtre séparée. Connecte-toi avec ton compte Proxmox. L’adresse par défaut est `https://hôte:8006`. Pour la personnaliser, utilise **Shell et consoles**. Les identifiants SSH ne sont pas transmis à cette fenêtre.

PiVErt compare la version de configuration avant d’écrire les ressources ou le réseau, puis relit le résultat. Si une tâche expire ou si le résultat reste incertain, vérifie la tâche côté Proxmox et actualise l’inventaire avant toute nouvelle tentative.

### Ajouter une clé SSH

1. Sur la ligne de l’instance en marche, choisis l’icône de clé ou **Gérer → Clé SSH**. Indique le compte Linux existant dans l’instance.
2. Choisis une clé publique de l’**Agent SSH** du poste ou du **Coffre**. Tu peux aussi importer un fichier `.pub` ou coller une clé publique OpenSSH sur une ligne.
3. Vérifie le compte, la clé et la cible puis clique sur **Ajouter la clé publique**. PiVErt ajoute la clé à `~/.ssh/authorized_keys` du compte. Il préserve les lignes existantes et signale une clé déjà présente, y compris si elle est soumise à des restrictions.

Dans un CT, l’opération passe par [pct exec](https://github.com/proxmox/pve-container/blob/master/src/PVE/CLI/pct.pm) sur le nœud, sans connexion SSH préalable au CT. Dans une VM Linux, elle passe par [qm guest exec](https://github.com/proxmox/qemu-server/blob/master/src/PVE/CLI/qm.pm). Active QEMU Guest Agent dans les ressources de la VM et installe et démarre son service dans l’OS invité. L’ajout de clé n’installe pas le serveur SSH et ne change ni son port, ni sa politique d’accès.

### Créer un CT ou une VM et installer une application

1. Ouvre **Infrastructure → Catalogue**. Choisis **Nouveau CT**, **Nouvelle VM** ou **CT existant**. Pour une création, choisis un modèle LXC ou une image ISO déjà disponible sur le nœud et un stockage de destination. Règle le VMID, le nom, les ressources et le réseau. L’installation du système d’une nouvelle VM se poursuit dans sa console.
2. Pour installer une application Docker, choisis son image et les ports. Les nouveaux CT sont non privilégiés. Avec une application, PiVErt active `nesting` et `keyctl` à la création. Sur un CT existant, vérifie la compatibilité Docker au préalable. L’option d’installation de `docker.io` nécessite Debian ou Ubuntu, APT et l’accès aux dépôts. Configure les volumes, comptes et secrets requis par l’application selon son image.
3. Par défaut, le port TCP écoute sur `127.0.0.1` dans le CT. Publier sur toutes ses interfaces IPv4 peut rendre le service joignable immédiatement selon le filtrage existant. Vérifie les accès avant de le faire. Après l’installation, **Créer la règle OPNsense** reprend les paramètres renseignés pour préparer une règle distincte.
4. Clique sur **Vérifier le plan** et confirme. Si seule une partie a réussi, l’instance créée reste en place. Vérifie son état, puis reprends depuis **CT existant** si nécessaire.

## CT et Docker

1. En mode personnel, ouvre **Connexion SSH** avec ton accès d’administration habituel au nœud. Utilise l’agent ou le coffre, coche **Mémoriser ce profil** et ouvre le relevé lu dans cette fenêtre. Une carte restaurée, une clé à usage unique et `host.local.json` restent réservés à l’inventaire. Conserve les restrictions des clés dédiées à la collecte.
2. Ouvre **Infrastructure → CT et Docker** ou **Instances → nom du CT → Gérer le CT et Docker**. Vérifie le nœud, le nom et le VMID. L’icône d’actualisation relit l’état du CT. Les boutons de démarrage, de redémarrage et d’arrêt propre utilisent [pct](https://github.com/proxmox/pve-container/blob/master/src/PVE/CLI/pct.pm). L’état affiché sur la carte reste celui du dernier inventaire.
3. Sur un CT en marche, choisis **Détecter Docker**. PiVErt utilise `pct exec` avec le client Docker du CT. Vérifie que le client cible bien son moteur local. Les conteneurs arrêtés et les images sans tag apparaissent aussi. **Logs** lit les 100 dernières lignes sur demande. Elles peuvent contenir des informations confidentielles.
4. **Images → Pull** télécharge une image. Pour un projet Compose, utilise **Compose → Pull** puis **Up** pour [appliquer les nouvelles images](https://docs.docker.com/reference/cli/docker/compose/up/). Chaque étape demande confirmation. **Redémarrer** relance les conteneurs existants. **Arrêter** conserve le projet et les volumes.

### Éditer un fichier Compose

PiVErt repère les projets à partir des [étiquettes Compose](https://github.com/docker/compose/blob/main/pkg/api/labels.go) des conteneurs existants, même arrêtés. Les projets sans conteneur ne figurent pas dans la liste. Il faut le module `docker compose` dans le CT et des chemins YAML absolus concordants dans le dossier du projet. Les liens symboliques sont refusés. L’ordre des fichiers est conservé. Si la commande d’origine dépend d’options particulières comme `--env-file` ou `--profile`, vérifie ces options dans le terminal avant toute application.

Clique sur **Modifier** à côté du fichier voulu. **Vérifier** envoie le YAML à [`docker compose config -q`](https://docs.docker.com/reference/cli/docker/compose/config/). **Enregistrer** répète la validation, contrôle l’empreinte de la version ouverte et crée une copie `.bak-…` dans le CT avant de remplacer le fichier. Le chemin de la sauvegarde s’affiche dans l’éditeur. Les sauvegardes peuvent contenir des secrets, comme l’original. Seul **Up** applique ensuite le projet enregistré. Les fichiers sont limités à 256 Kio en UTF-8. L’édition nécessite un shell POSIX et les outils usuels du CT, dont `mktemp`, `readlink` et `sha256sum`.

Les connexions utilisent l’empreinte du nœud et l’identité SSH du profil actif. PiVErt vérifie à nouveau la cible avant chaque opération. Les journaux, les fichiers et les sorties de terminal restent hors des projets, de leurs exports et du contexte de l’assistant. Si une commande expire, vérifie l’état distant avant de la relancer.

## Shell et consoles

Dans **Infrastructure → Shell et consoles**, sélectionne le nœud ou un CT, puis **Ouvrir la console intégrée**. Le [terminal interactif](https://xtermjs.org/docs/guides/using-addons/) utilise le profil SSH du relevé actif. Il faut un terminal autorisé sur le nœud et, pour un CT, les droits sur `pct enter`. Les commandes s’exécutent directement avec les droits de la session. Ferme la console pour te déconnecter. Le serveur ferme aussi la session après dix minutes sans saisie ou au verrouillage du coffre pour une clé du coffre.

Pour les [consoles officielles Proxmox](https://github.com/proxmox/pve-manager/blob/master/www/manager6/Utils.js), dont noVNC pour les VM, vérifie l’adresse HTTPS et le nom du nœud. **Ouvrir dans PiVErt** utilise une fenêtre Desktop avec un profil WebView2 privé distinct. Utilise **Proxmox VE** dans cette fenêtre pour te connecter puis **Console** pour revenir à l’instance. Les redirections vers une autre origine sont bloquées. Si ton fournisseur de connexion en a besoin, utilise **Dans le navigateur**. La console officielle utilise uniquement tes droits Proxmox. Depuis **Instances**, clique sur le nom puis **Console Proxmox** pour présélectionner un invité.

## Règles OPNsense

L’identifiant de la VM dans PiVErt sert à situer le routeur sur le schéma. L’autorisation d’ajouter une règle vient directement d’OPNsense.

1. Dans **Système → Accès → Utilisateurs** sur OPNsense, choisis un compte dédié disposant des droits nécessaires au filtrage. Dans **Clés API**, crée une paire propre à PiVErt et garde le fichier téléchargé confidentiel. Le [guide officiel de création des clés](https://docs.opnsense.org/development/how-tos/api.html#creating-keys) détaille la procédure.
2. Dans **Réseau → Règles OPNsense**, vérifie l’adresse HTTPS du pare-feu et importe le fichier `apikey.txt` ou remplis les deux champs manuellement. Pour une autorité privée, sélectionne son certificat public PEM de confiance. Pour un certificat autosigné, utilise le certificat public vérifié de l’appareil. Le nom du serveur doit correspondre. La validation TLS reste active.
3. L’enregistrement dans le coffre est sélectionné par défaut. Saisis la phrase du coffre ou crée-le, puis clique sur **Enregistrer**. Avec **Tester et se connecter**, la sauvegarde précède le test réseau. Une erreur de connexion n’efface donc pas l’accès enregistré. Pour une session temporaire, décoche l’enregistrement. Après réouverture, déverrouille le coffre puis sélectionne l’adresse enregistrée. Pour renouveler la clé, saisis la même adresse et confirme son remplacement. Si une ancienne clé n’avait jamais été enregistrée, réimporte le fichier API. Le coffre commun avec SSH se verrouille après dix minutes d’inactivité. Les profils OPNsense y sont chiffrés séparément. Les projets et leurs exports ne contiennent pas ces accès.
4. Choisis l’interface d’entrée, l’action, les IPv4 ou réseaux CIDR source et destination, le protocole TCP ou UDP et un port de destination. Vérifie les paramètres et le pare-feu cible dans l’aperçu. Il expire après deux minutes.
5. **Créer la règle désactivée** ajoute une règle réelle via [l’API de filtrage](https://docs.opnsense.org/development/api/core/firewall.html). PiVErt vérifie le nom, envoie une seule création et relit le statut désactivé. En cas de réponse interrompue, vérifie la présence de la règle dans OPNsense avant toute nouvelle tentative.
6. Pour activer ou désactiver une règle, ouvre **Règles PiVErt** et vérifie la cible. Après une création, tu peux aussi choisir directement **Activer la règle**. Vérifie l’ordre des règles, les changements en attente et ton accès d’administration avant de confirmer **Appliquer et recharger**. Le rechargement applique aussi les autres changements de filtrage en attente sur ce pare-feu.

Le connecteur requiert les règles modernes de l’API de filtrage avec les actions `getRule`, `searchRule` et `addRule`, ainsi que `toggleRule` et `apply` pour le changement d’état. Les règles historiques et le NAT restent gérés dans OPNsense. Les consoles et ce connecteur sont réservés au mode personnel. La simulation et le fichier HTML autonome ne déclenchent aucune écriture.

### Passage à la graphie PiVErt

Les nouveaux téléchargements portent le nom **PiVErt**. Les archives antérieures utilisent la graphie **Pivert**. Sur un système sensible à la casse, adapte les noms des fichiers dans tes scripts de téléchargement. Le service `pivert`, le répertoire `~/.pivert`, les variables `PIVERT_*` et les formats d’import restent identiques.

Si tu utilises le fichier HTML autonome, exporte tes projets depuis ton ancien fichier avant de passer au nouveau. Selon le navigateur, le stockage local peut dépendre du chemin exact du fichier. Les exports de projets conservent la version choisie et ne transfèrent pas l’ensemble de l’historique.

## Hébergement dans un LXC Debian ou Ubuntu

1. Prépare un conteneur non privilégié compatible avec le binaire Linux x64. Utilise un compte de service dédié nommé `pivert`. L’hôte Proxmox ne nécessite aucune installation.
2. Extrais l’archive Linux vérifiée dans un dossier temporaire. Installe le contenu du répertoire `PiVErt` dans `/opt/Pivert`. L’unité systemd conserve ce chemin historique, majuscules comprises. Les fichiers applicatifs doivent être lisibles par le service. Conserve les exécutables en lecture seule pour ce compte.
3. Crée `/var/lib/pivert` avec propriétaire `pivert` et permissions 0700. Comme utilisateur `pivert`, lance `PIVERT_DATA_DIR=/var/lib/pivert /opt/Pivert/node /opt/Pivert/scripts/account.mjs manager admin --otp`. Conserve le secret et le mot de passe séparément.
4. Adapte [l’unité systemd](../deploy/pivert.service) à l’origine HTTPS qui sera réellement utilisée. Installe-la dans `/etc/systemd/system`, puis exécute `systemctl daemon-reload` et `systemctl enable --now pivert` dans le conteneur. Utilise un reverse proxy HTTPS dans ce même conteneur pour accéder à la boucle locale. Consulte [le guide du serveur](serveur.md).
5. Contrôle le démarrage avec `systemctl status pivert`. Sauvegarde le dossier privé avant toute mise à niveau.

## Mises à jour et publication

La variable `PIVERT_CHECK_UPDATES=yes` active la vérification au démarrage puis toutes les 24 heures. Seule la dernière version publique de GitHub est consultée. La console signale une version stable plus récente. Aucun paquet n’est installé automatiquement.

La CI compile et teste les sources sur les branches. Un tag distant `vX.Y.Z` correspondant à la version du manifeste déclenche la publication sur GitHub Releases et GHCR après validation des contrôles. Les tags suffixés sont marqués comme préversions. La CI génère les empreintes et signe la provenance des distributions via [GitHub Artifact Attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). Les tags locaux restent sans effet sur la publication.

Pour publier une démo fictive, active GitHub Pages avec GitHub Actions comme source puis lance manuellement **Démo autonome** sur la branche voulue. Le seul fichier publié est la compilation autonome, sans données locales ni API. Avant de lancer le workflow, vérifie que le site Pages du dépôt est réservé à cette démo.
