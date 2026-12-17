# Installation et distribution

## Installation rapide

La [dernière version stable](https://github.com/tomasgosselin/pivert/releases/latest) cible Windows x64. Depuis la version 2.5.0, seuls le MSI, l’EXE et le ZIP Windows sont publiés automatiquement. Les autres paquets restent accessibles dans [la version 2.4.0](https://github.com/tomasgosselin/pivert/releases/tag/v2.4.0). Compare le résultat de `Get-FileHash` à `SHA256SUMS`. Pour vérifier l’attestation GitHub, utilise `gh attestation verify FICHIER --repo tomasgosselin/pivert`.

Les compilations de test se trouvent dans **Actions → PiVErt** sur GitHub. Elles nécessitent une session GitHub et expirent. Le menu **Mises à jour** ignore ces compilations et les préversions.

| Cible | Démarrage |
| --- | --- |
| Démo autonome | Ouvre `PiVErt/dist/PiVErt.html` dans le ZIP extrait. La démo fonctionne avec les données fictives ou tes imports, sans serveur. |
| Windows x64 | Extrais l’artefact **PiVErt-Windows-x64** si tu viens d’Actions. Lance `PiVErt-Windows-x64.msi` puis ouvre **Démarrer → PiVErt**. |
| Windows x64 portable | Ouvre `PiVErt-Windows-x64.exe`. Dans l’archive ZIP, utilise `PiVErt.exe` pour Desktop ou `Start.cmd` pour le navigateur. |
| Linux x64 | Extrais le fichier tar.gz, puis exécute `./PiVErt/Start.command`. |
| macOS Apple Silicon | Extrais le tar.gz, puis ouvre `PiVErt/Start.command` dans le terminal. |
| Docker Compose | Suis [le guide du serveur](serveur.md). |

Les portables contiennent Node.js et les dépendances de production. Le navigateur doit être présent sur le poste. Linux et macOS affichent l’adresse à ouvrir. Le serveur local écoute en boucle locale. Si ton système refuse une application non signée par son éditeur, utilise les sources dans un environnement de confiance. L’attestation GitHub vérifie la provenance de l’archive et ne remplace pas la notarisation macOS.

## Premiers pas sur Windows x64

Depuis la 2.5.3, PiVErt Desktop affiche le numéro d’une nouvelle version Windows à côté de **Mises à jour**. Dans le menu réduit, un point signale sa disponibilité. Clique sur l’entrée pour ouvrir la mise à jour.

Déjà installé ? Dans **Administration → Mises à jour**, clique sur **Vérifier les mises à jour** puis **Mettre à jour et relancer PiVErt**. Depuis la 2.5.0 ou une version antérieure, lance encore une fois le nouveau MSI et laisse cochée l’option **Fermer l’ancienne version et ouvrir PiVErt** au dernier écran. [Le guide d’installation](#pivert-desktop) explique où se trouvent tes projets, tes profils et ton coffre.

1. Télécharge [le MSI pour Windows](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), installe-le et ouvre **Démarrer → PiVErt**. Tu peux aussi lancer [l’exécutable portable](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.exe). Voir les [autres plateformes](#installation-rapide).
2. Dans **Vue d’ensemble**, choisis **Connexion SSH**. Vérifie l’empreinte du nœud et utilise une clé d’administration de ton agent ou du coffre. Garde **Mémoriser ce profil et reconnecter le nœud au démarrage** et clique sur **Connecter le nœud**. PiVErt relira automatiquement le nœud à la prochaine ouverture.
3. Dans **Instances**, clique sur **Gérer** ou directement sur l’icône de clé. Tu peux aussi ouvrir la fiche depuis la carte ou la recherche. Pour une modification, vérifie le plan puis clique sur **Appliquer**. Ouvre **Activité** pour suivre ses étapes et son résultat. Les commandes utilisent les droits de ton compte. Le bouton **Proxmox VE** ouvre l’interface complète du nœud ou de l’instance dans une fenêtre Desktop distincte.
4. Dans [**Catalogue → Déployer une application**](#déployer-une-application-et-ses-accès), choisis ton image, nomme le CT et sélectionne sa zone. Ajoute les réseaux, CT, VM ou IPv4 autorisés sous **Qui peut y accéder ?** Clique sur **Vérifier le déploiement** puis **Appliquer**. PiVErt affiche l’avancement, l’adresse et les règles appliquées.
5. Pour les accès entre réseaux, connecte OPNsense directement dans le catalogue ou réutilise le profil chiffré de [Règles OPNsense](#règles-opnsense). Vérifie les changements de filtrage en attente avant de lancer un déploiement routé. Retrouve ensuite l’application, ses journaux et ses images dans [CT et Docker](#ct-et-docker).

**Enregistrer** sur la carte crée un projet. **Actualiser par SSH** relit le nœud et conserve les zones et affectations compatibles. Une carte restaurée ne déclenche aucune connexion. Pour y retrouver les commandes, reconnecte le profil du nœud. Avec **Start.cmd**, utilise le lien privé du lanceur. Le serveur personnel écoute en local, par défaut sur `127.0.0.1:4310` pour Start.cmd et `127.0.0.1:4312` pour Desktop.

## PiVErt Desktop

Le fichier Windows x64 inclut le serveur et l’interface. Il utilise .NET Framework 4.8 et le [runtime WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). PiVErt démarre un serveur personnel local sur le port 4312 ou sur un port libre. Il garde le lien de lancement dans la fenêtre. La fermeture de la fenêtre arrête son serveur. Un seul PiVErt Desktop est ouvert à la fois par compte dans la session Windows.

1. Avant de quitter l’ancienne version, vérifie si **Aperçu du relevé** s’affiche. Pour reprendre ces données, choisis **Actualiser la carte active** après vérification de l’hôte et clique sur **Enregistrer**.
2. Sauvegarde ton dossier de données. Le chemin par défaut est `%USERPROFILE%\.pivert`. Si tu utilises `PIVERT_DATA_DIR`, garde le même chemin absolu. Les projets et révisions restent dans `projects.sqlite`. Les profils et le coffre chiffré restent dans `ssh.sqlite`. Les fichiers de configuration de ce répertoire restent en place. Pour l’ancien connecteur par fichier, place ton `host.local.json` dans le dossier de données de Desktop.
3. Pour une première installation ou depuis une version antérieure à 2.5.1, lance le MSI avec le même compte Windows. Lis la licence, accepte-la si tu es d’accord puis choisis **Installer**. À la fin, l’option **Fermer l’ancienne version et ouvrir PiVErt** est cochée. Clique sur **Terminer**. Le lanceur installé dans `%LOCALAPPDATA%\PiVErt\PiVErt.exe` demande à l’ancienne fenêtre de se fermer normalement. En cas de modifications non enregistrées, tu peux refuser cette fermeture.
4. À la première ouverture, sélectionne ta carte dans **Mon parc → Inventaires**. Desktop utilise son propre stockage d’interface pour la langue, le thème et le dernier projet. Une carte non enregistrée dans le navigateur ne peut pas être transférée automatiquement. Les projets du fichier HTML autonome nécessitent un export puis un import.
5. Depuis la version 2.5.1 installée par MSI, ouvre **Administration → Mises à jour** puis **Vérifier les mises à jour**. Pour une nouvelle version stable, clique sur **Mettre à jour et relancer PiVErt**. Le téléchargement se fait dans PiVErt. Si l’empreinte SHA-256 diffère de celle publiée, la fenêtre reste ouverte. Après vérification, PiVErt ferme la session, lance Windows Installer et rouvre la version installée. Les accès mémorisés peuvent reprendre automatiquement dans la nouvelle version. L’EXE portable et le navigateur conservent le téléchargement manuel.

Pour désinstaller la version MSI, ouvre **Paramètres Windows → Applications → Applications installées → PiVErt Desktop → Désinstaller**. Windows retire le lanceur et le raccourci. Les projets, les profils, le coffre, le cache des versions et le profil WebView2 sont conservés.

L’application décompresse chaque version une seule fois sous `%LOCALAPPDATA%\PiVErt\versions`. Le profil d’interface WebView2 reste sous `%LOCALAPPDATA%\PiVErt\WebView2`. Seule la fenêtre Desktop installée peut déclencher l’installation depuis le canal privé du lanceur. La vérification utilise [l’empreinte de l’artefact GitHub](https://docs.github.com/en/rest/releases/assets). Le MSI et les exécutables ne sont pas signés par un éditeur.

## Administrer un nœud

Depuis **Vue d’ensemble → Connexion SSH**, renseigne le nœud et [vérifie son empreinte](inventaire.md#inventaire-ssh-facultatif). Sélectionne une identité de l’agent SSH du poste ou du coffre, coche **Mémoriser ce profil et reconnecter le nœud au démarrage** et clique sur **Connecter le nœud**. Un accès limité à la collecte ne permet pas de lancer les commandes d’administration. Utilise un compte autorisé à exécuter `pvesh`, `pct` et `qm` sur ce nœud. Les commandes personnelles par SSH concernent un hôte indépendant à la fois.

Au prochain lancement, PiVErt vérifie le dernier nœud activé et relit son inventaire. Si le profil dépend de l’agent SSH, la clé doit toujours y être disponible. Si une carte est ouverte, la reprise exige la révision déjà associée à ce profil. Pour choisir un autre hôte, utilise **Autre connexion**. **Déconnecter SSH** interrompt la reprise sans supprimer le profil.

Le coffre est commun à SSH et OPNsense. Après la mise à jour, déverrouille-le une fois avec **Rouvrir le coffre SSH et OPNsense avec mon compte Windows** coché. Toute personne utilisant cette session Windows ouverte pourra retrouver ces accès. **Verrouiller** désactive cette réouverture. Si l’option est décochée ou indisponible, le coffre se verrouille après dix minutes d’inactivité. Tu peux [définir un PIN](inventaire.md#choisir-une-identité) pour le rouvrir sans la phrase. [Protection et sauvegarde du coffre](inventaire.md#choisir-une-identité).

Dans **Instances**, clique sur **Gérer**. Tu peux aussi partir du nom sur la carte ou de la recherche. Vérifie le nœud, le VMID et le nom de la cible à la confirmation.

- **Résumé** donne accès aux commandes de démarrage, d’arrêt propre et de redémarrage, à la console et aux outils du CT. L’icône d’actualisation relit l’état.
- **Ressources** permet de régler les cœurs, la RAM et le démarrage automatique, ainsi que le swap d’un CT ou l’agent invité d’une VM. Certains changements nécessitent un arrêt complet puis un démarrage.
- **Réseau** permet d’ajouter ou de modifier une interface, de choisir une zone, un bridge, un VLAN et le filtrage Proxmox. Pour un CT, on peut aussi régler l’IPv4 et la passerelle. Depuis un écart dans **Exploration**, clique sur **Vérifier et appliquer**, puis **Utiliser la cible**. Vérifie le port avant de confirmer le changement. Un déplacement sur le dessin seul reste local. Un changement de réseau peut interrompre les connexions.
- **Snapshots et clone** liste les instantanés, en crée un ou fait un clone complet vers un VMID libre. Vérifie les capacités du stockage et les adresses du clone avant de le démarrer.
- **Proxmox VE** ouvre l’administration officielle sur le nœud ou l’instance pour les autres opérations. Desktop utilise une fenêtre séparée. Connecte-toi avec ton compte Proxmox. L’adresse par défaut est `https://hôte:8006`. Pour la personnaliser, utilise **Shell et consoles**. Les identifiants SSH ne sont pas transmis à cette fenêtre.

Dans **Gérer** ou **CT et Docker**, examine le plan et clique sur **Appliquer**. Tu peux fermer la fiche ou agir sur un autre invité pendant l’opération. Le même invité reste réservé jusqu’au résultat. Pour un clone, la réservation couvre aussi le VMID de destination.

Le panneau **Activité** affiche les opérations en cours et leur historique sur disque. Déplie une ligne pour suivre les étapes. Après un rechargement, le serveur local continue l’opération et le même onglet peut retrouver le profil actif. Le coffre doit rester déverrouillé et la clé disponible. Les opérations interrompues restent visibles avec un résultat non confirmé. Aucune commande ne repart automatiquement.

Un résultat **non confirmé** signifie que PiVErt n’a pas pu vérifier l’état attendu. Actualise l’instance et consulte les tâches Proxmox avant toute nouvelle tentative. Pour en discuter, ouvre **CT et Docker → Assistant → Examiner le CT** et vérifie l’[aperçu des données](pili.md#reprendre-une-discussion).

PiVErt compare la version de configuration avant d’écrire les ressources ou le réseau, puis relit le résultat. Si une tâche expire ou si le résultat reste incertain, vérifie la tâche côté Proxmox et clique sur **Actualiser maintenant**. Le bouton **Actualiser** près des commandes de démarrage et d’arrêt recharge l’onglet ouvert sans renvoyer la commande. Dans **Résumé**, il relit l’état, le CPU, la mémoire, les interfaces et les disques.

### Ajouter une clé SSH

1. Sur la ligne de l’instance, choisis l’icône de clé ou **Gérer → Clé SSH**. Indique un compte existant. Pour une VM, vérifie la **Méthode d’ajout de la clé**. Si le bouton est grisé, le motif s’affiche juste au-dessus.
2. Choisis une clé publique de l’**Agent SSH** du poste ou du **Coffre**. Tu peux aussi importer un fichier `.pub` ou coller une clé publique OpenSSH sur une ligne.
3. Vérifie le compte, la clé et la cible puis clique sur **Ajouter la clé publique**. L’instance doit être en marche. PiVErt conserve les lignes existantes et signale une clé déjà présente, y compris si elle est soumise à des restrictions. Le service SSH et les règles d’accès restent inchangés.

Pour un CT ou une VM Linux, PiVErt ajoute la clé dans `~/.ssh/authorized_keys` avec [pct exec](https://github.com/proxmox/pve-container/blob/master/src/PVE/CLI/pct.pm) ou [qm guest exec](https://github.com/proxmox/qemu-server/blob/master/src/PVE/CLI/qm.pm). Pour une VM OPNsense, sélectionne **OPNsense · API** et le profil du coffre. PiVErt vérifie qu’une adresse MAC de la VM figure dans la [vue des interfaces](https://docs.opnsense.org/development/api/core/interfaces.html), puis ajoute la clé au [compte OPNsense](https://docs.opnsense.org/development/api/core/auth.html). Ce chemin fonctionne indépendamment de QEMU Guest Agent. Le profil doit avoir les droits de consulter les interfaces et de modifier les utilisateurs.

Si aucun profil n’est enregistré, clique sur **Enregistrer un accès API OPNsense** et indique l’URL HTTPS, le fichier API et, si nécessaire, le certificat PEM. La clé SSH et le compte saisis restent dans la fiche. Si l’agent répond et qu’aucun profil API n’est disponible, PiVErt propose QEMU. Sur OPNsense, privilégie l’API pour conserver la clé dans la configuration du pare-feu.

### Tester la connexion SSH

1. Dans **Clé SSH**, choisis le compte et la clé à vérifier puis **Tester la connexion SSH**. Une clé collée ou importée nécessite que l’agent SSH du poste ou le coffre déverrouillé dispose de la clé privée correspondante.
2. Vérifie l’adresse IPv4 ou le nom DNS de l’instance et le port SSH. Tu peux saisir l’adresse même quand QEMU ne répond pas. **Relever les adresses IP** interroge le CT ou l’agent de la VM quand il est disponible.
3. Clique sur **Se connecter**. Au premier contact, compare l’empreinte affichée avec la clé hôte SSH de l’instance avant de la confirmer. PiVErt mémorise localement l’adresse, le port et l’empreinte après une authentification réussie. Une empreinte différente bloque la connexion.

Le test ouvre une connexion depuis ton PC avec cette seule clé et la ferme sans lancer de commande. Un succès confirme l’accès SSH à cette adresse. La clé pouvait déjà être autorisée. En cas d’échec, vérifie le diagnostic avant de retenter l’ajout.

### Activer QEMU Guest Agent

Dans **Gérer → Clé SSH**, clique sur **Activer dans Proxmox**. PiVErt conserve les autres options de l’agent, relit la configuration et indique si l’activation attend le prochain démarrage complet. Il laisse la VM en marche. Sur un pare-feu, assure-toi d’avoir un autre accès au nœud avant d’interrompre le réseau.

- **OPNsense**. Avec le profil API du pare-feu, clique sur **Installer et activer dans OPNsense**. PiVErt installe [os-qemu-guest-agent](https://docs.opnsense.org/manual/virtuals.html#kvm) s’il est absent, active le [service QEMU](https://docs.opnsense.org/development/api/plugins/qemuguestagent.html) et vérifie son état. Ces opérations demandent les droits sur les interfaces, le service et, pour une installation, les [extensions](https://docs.opnsense.org/development/api/core/firmware.html).
- **Linux**. Le paquet `qemu-guest-agent` doit être installé et son service démarré dans la VM. L’ajout de clé a besoin de la commande `guest-exec`.

Clique sur **Vérifier l’agent** après le démarrage. PiVErt affiche **L’agent répond** uniquement après une réponse à la commande de contrôle envoyée par Proxmox.

### Déployer une application et ses accès

Sur un nœud connecté en SSH avec les droits de création et de gestion, ouvre **Déployer une application** depuis la vue d’ensemble ou le **Catalogue**.

1. Choisis l’application ou indique une image Docker accessible depuis le CT. Donne un nom au nouveau CT, par exemple `portail`.
2. Choisis sa zone, par exemple **Web**. PiVErt reprend les zones de la carte. Si la VM OPNsense du nœud est identifiée, il rapproche aussi les adresses MAC de ses cartes et [les interfaces OPNsense](https://docs.opnsense.org/development/api/core/interfaces.html). Si la correspondance est incertaine, sélectionne le bridge et le VLAN.
3. Sous **Qui peut y accéder ?**, ajoute les machines et réseaux autorisés à joindre le port TCP. Par exemple, choisis le CT du proxy dans Web et le réseau Management. Pour un CT ou une VM, PiVErt relève l’IPv4 en direct via `pct exec` ou QEMU Guest Agent. Tu peux aussi saisir une IPv4 ou un réseau CIDR. Les règles suivent les adresses. Prévois des adresses stables pour les clients et pour le service.
4. Si les clients passent par OPNsense, sélectionne son profil du coffre. Tu peux aussi importer le fichier API et le certificat de confiance depuis le catalogue. Le compte doit pouvoir consulter, ajouter, activer, supprimer et appliquer les [règles du filtre](https://docs.opnsense.org/development/api/core/firewall.html). La lecture de la vue d’ensemble des interfaces permet la détection des sous-réseaux. Sinon, indique l’interface d’entrée du trafic.
5. Ouvre **Vérifier le déploiement**. Vérifie les accès et les réglages proposés. **Appliquer** lance l’ensemble. Le rechargement du filtre OPNsense applique également ses autres changements en attente. Laisse PiVErt ouvert jusqu’au résultat.

**Réglages proposés.** Le catalogue choisit un VMID libre, un stockage CT et un [modèle LXC](https://raw.githubusercontent.com/proxmox/pve-docs/master/pct.adoc) standard Debian ou Ubuntu. En l’absence de modèle compatible, il propose de télécharger Debian si un stockage accepte les modèles et que le catalogue `pveam` est disponible. Le CT utilise DHCP par défaut. Réserve l’adresse attribuée ou choisis une IPv4 fixe avec sa passerelle. Les ressources et les ports sont modifiables dans **Réglages du CT, de l’image et des ports**. Le CT doit pouvoir joindre les dépôts APT et le registre Docker.

**Ce que PiVErt applique.** Le nouveau CT est non privilégié avec démarrage automatique, `nesting` et `keyctl`. PiVErt active [son pare-feu Proxmox](https://raw.githubusercontent.com/proxmox/pve-docs/master/pve-firewall.adoc), refuse par défaut le trafic entrant et autorise les sources sélectionnées sur le port TCP du CT. Il conserve le réglage global du datacenter. Dans le CT, il installe Docker et un filtre nftables persistant [avant la traduction d’adresse](https://wiki.nftables.org/wiki-nftables/index.php/Netfilter_hooks). Ce filtre protège le port même si le pare-feu global est désactivé.

Dans l’exemple, le proxy local et Management ont chacun leur règle Proxmox. Seul Management a besoin d’une règle OPNsense. PiVErt crée les règles routées désactivées, les vérifie, les active puis applique le lot. Il lance le conteneur sur l’IPv4 du CT et vérifie le port TCP depuis le CT. L’adresse et le bilan s’affichent à la fin. Vérifie aussi l’accès depuis un client autorisé, car les routes et les règles existantes peuvent toujours bloquer le trafic.

**En cas d’interruption.** PiVErt indique l’étape en cause, conserve le CT et tente d’arrêter le conteneur lancé et de retirer les règles OPNsense de cette tentative. Si le CT reste identifiable, relis le plan de reprise sur ce CT puis clique sur **Appliquer** pour continuer dans la même session. Les étapes restent dans **Activité**. Le plan de reprise est conservé en mémoire jusqu’à l’arrêt du serveur. Après une fermeture complète ou si une opération reste incertaine, vérifie le VMID, l’état de Docker et les règles marquées PiVErt avant de recommencer.

Ce parcours gère une image et un port TCP IPv4. Les secrets, comptes et volumes propres à l’application restent à configurer selon l’image. Pour gérer le conteneur et ses journaux, ouvre **Gérer l’instance**.

### Créer un CT ou une VM et installer une application

Pour une instance seule, choisis **Nouveau CT** ou **Nouvelle VM** dans le catalogue. Choisis le modèle LXC ou l’ISO, le stockage, les ressources et le réseau. Confirme le plan. L’installation d’une VM se poursuit dans sa console.

Pour une application dans un **CT existant**, vérifie d’abord sa compatibilité Docker. L’installation facultative de `docker.io` nécessite Debian ou Ubuntu et APT. Par défaut, le port écoute sur `127.0.0.1` dans le CT. Une publication sur toutes ses interfaces IPv4 peut rendre le service joignable immédiatement. Ce parcours conserve les règles du CT. **Créer la règle OPNsense** permet ensuite de préparer une règle distincte.

## CT et Docker

1. En mode personnel, ouvre **Connexion SSH** avec ton accès d’administration habituel au nœud. Utilise l’agent ou le coffre, coche **Mémoriser ce profil** et ouvre le relevé lu dans cette fenêtre. Une carte sans association locale, une clé à usage unique et `host.local.json` restent réservés à l’inventaire. Conserve les restrictions des clés dédiées à la collecte.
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
3. Laisse l’enregistrement dans le coffre coché et clique sur **Tester et se connecter**. PiVErt enregistre le profil avant le test. **Enregistrer** seul permet de préparer un accès hors ligne. Pour renouveler la clé, saisis la même adresse et confirme son remplacement. Les profils sont chiffrés séparément et restent hors des projets et des exports.
4. Choisis l’interface d’entrée, l’action, les IPv4 ou réseaux CIDR source et destination, le protocole TCP ou UDP et un port de destination. Vérifie les paramètres et le pare-feu cible dans l’aperçu. Il expire après deux minutes.
5. Sur le plan de création, **Appliquer** ajoute une règle réelle désactivée via [l’API de filtrage](https://docs.opnsense.org/development/api/core/firewall.html). PiVErt vérifie le nom, envoie une seule création et relit le statut désactivé. En cas de réponse interrompue, vérifie la présence de la règle dans OPNsense avant toute nouvelle tentative.
6. Pour activer ou désactiver une règle, ouvre **Règles PiVErt** et vérifie la cible. Après une création, tu peux aussi choisir directement **Activer la règle**. Vérifie l’ordre des règles, les changements en attente et ton accès d’administration avant de cliquer sur **Appliquer**. Le rechargement applique aussi les autres changements de filtrage en attente sur ce pare-feu.

La connexion suit la fenêtre quand tu changes de page. Au prochain lancement, PiVErt relit les interfaces du dernier pare-feu connecté si le coffre peut se rouvrir. **Déconnecter** désactive la reprise de ce pare-feu. Un accès temporaire reste en mémoire pendant la navigation et expire après dix minutes sans utilisation ou à la fermeture de PiVErt.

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

Depuis la 2.5.3, PiVErt Desktop consulte la dernière version stable publique sur GitHub à l’ouverture puis toutes les 30 minutes quand la fenêtre est visible. Aucun inventaire n’est envoyé. Lorsqu’une version plus récente propose un paquet Windows, son numéro apparaît à côté de **Mises à jour**. Un petit point le remplace dans le menu réduit. Clique sur cette entrée pour retrouver la version détectée. PiVErt attend ton clic avant de télécharger ou d’installer le paquet. Les problèmes de connexion restent silencieux en arrière-plan.

Pour le serveur en console, la variable `PIVERT_CHECK_UPDATES=yes` active séparément une vérification au démarrage puis toutes les 24 heures. La console signale une version stable plus récente.

Un tag distant `vX.Y.Z` correspondant au manifeste déclenche directement la construction et la publication des paquets Windows sur GitHub Releases. Les tags suffixés sont marqués comme préversions. La CI génère les empreintes et signe la provenance des distributions via [GitHub Artifact Attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). Pour lancer la suite complète avec les parcours navigateur et l’essai d’installation du MSI, utilise **Actions → PiVErt → Run workflow**. Les demandes de fusion exécutent les tests sans fabriquer d’installateur.

Pour publier une démo fictive, active GitHub Pages avec GitHub Actions comme source puis lance manuellement **Démo autonome** sur la branche voulue. Le seul fichier publié est la compilation autonome, sans données locales ni API. Avant de lancer le workflow, vérifie que le site Pages du dépôt est réservé à cette démo.
